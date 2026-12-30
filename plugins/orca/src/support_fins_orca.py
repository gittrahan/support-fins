# /// script
# requires-python = ">=3.12"
# dependencies = ["numpy>=2.0", "mini-racer==0.14.1"]
#
# [tool.orcaslicer.plugin]
# name = "Support Fins"
# description = "Adds printfins.com breakaway support fins under overhangs at slice time. Parts with Orca supports turned on are left alone."
# author = "Matthew Trahan (engine), J (Orca plugin)"
# version = "0.7.0"
# type = "slicing-pipeline"
# ///
"""Support Fins for OrcaSlicer -- fins added at slice time.

WHAT IT DOES
  When Orca slices a part, this plugin runs the printfins.com fin engine on the
  part as it sits on the plate, then adds the fin (and bed pad) cross-sections to
  every layer as ordinary printed geometry. Orca then builds walls, infill and
  G-code for the fins like any other part of the model. Nothing is exported or
  re-imported, and the fins follow the part: rotate it, re-slice, new fins.

WHY AT SLICE TIME
  Orca's model API is read-only for plugins (no add-object / import-mesh call), so
  fins can't be dropped onto the plate. The slicing pipeline IS writable: at
  Step.posSlice a plugin may edit each layer's slice polygons, and Orca's own
  samples ("Inset Every Slice", "Twistify") show the edits flowing through to
  perimeters, infill and G-code. A fin is geometry; after slicing, geometry is
  just per-layer polygons. So we slice the fin mesh ourselves and hand Orca the
  polygons it would have got from a finned STL.

TURNING IT ON
  The process preset has to list the plugin (Others > Slicing Pipeline Plugin). "Turn on
  Support Fins" in the Plugins dialog adds it to the current preset, "Turn off Support
  Fins" takes it out (src/turn_on.py).

WHICH PARTS GET FINS
  Every part on the plate whose "Enable support" is OFF. Turn Orca's supports on
  for a part and this plugin leaves it alone -- so the choice between fins and
  Orca supports is the existing per-object support toggle. `apply_to = "all"` in
  the plugin config ignores the toggle.

THE ENGINE
  The fin geometry is Matthew Trahan's printfins.com engine (MIT), unmodified,
  bundled from web/*.js with esbuild and run in an embedded V8 (mini-racer) --
  so the fins match the website instead of being a re-implementation that drifts.

RESULTS
  When slicing finishes, one Orca notification lists each re-sliced part's result: walls and
  tines added, and -- quality first -- overhangs left bare and why. A warning when
  something needs a look, a serious warning when a part got no fins (a bad config).
  Parts skipped for their Orca supports are named once, and so is a missing numpy
  (src/no_fins.py).
  The full diagnostics still go to support_fins_log.jsonl next to the plugin.

LIMITS (spike)
  * The fins appear in the sliced Preview, not in the Prepare 3D view.
  * The slicing-pipeline API is marked research/experimental by Orca.
  * One fin set per print object (all instances of an object share it).
"""
import copy
import json
import os
import threading
import time

import orca

_NUMPY_ERROR = None
try:  # numpy and mini-racer are installed by Orca from the PEP 723 header above
    import numpy as np
except ImportError as e:   # the first slice says so (src/no_fins.py)
    np = None
    _NUMPY_ERROR = f"{type(e).__name__}: {e}"
_NUMPY_MA_ERROR = None
try:
    # np.unique imports numpy.ma on its first call, which was in the middle of the first
    # slice. A user on Linux got no fins from an error there, not yet explained ("cannot
    # import name 'core' from partially initialized module 'numpy.ma'"). Loaded with the
    # plugin instead, off the slicing worker.
    import numpy.ma  # noqa: F401
except Exception as e:   # the first slice tries again; its log line keeps this error
    _NUMPY_MA_ERROR = f"{type(e).__name__}: {e}"

ENGINE_JS = "__FINS_ENGINE_JS__"   # replaced by build.py with the esbuild bundle
CONFIG_PAGE = "__SF_CONFIG_PAGE__"   # replaced by build.py: src/config_page.html + config_page.js
VERSION = "0.7.0"   # stamped by build.py (plugins/shared/version.py), as the header's

# The plugin's own config keys, and its whole default config: Orca's "Restore defaults"
# writes this back as the stored config, so a default listing every setting would pin
# those users to today's defaults for good. Every other key is a setting from options.json, the
# schema every plugin dialog is built from (mode, gap, threshold, padStyle, cutout,
# sway.on, ...), in the engine's units: a percent setting is value / 100, as
# coverage 0.5 always was here. They go to the engine through host_options, which
# checks each one, so a typo or a bad value fails the slice with the engine's own
# message rather than quietly printing default fins.
# this plugin's name in options.json's hosts lists (an option only some hosts show)
HOST = "orca"

_DEFAULTS = {
    "enabled": True,
    "apply_to": "no-supports",   # "no-supports" | "all"
}
# Older configs' names: tine_density is tineDensity; bed_pad false is padStyle "off".
_ALIASES = {"tine_density": "tineDensity"}

# ---------------------------------------------------------------------------------
# Engine
# ---------------------------------------------------------------------------------
# host_engine() starts V8 with the bundle, host_compute() runs it on a soup
# __SUPPORTFINS_HOST__ (build.py inlines plugins/shared/py/supportfins_host.py here)


# V8's JIT on macOS. Orca 2.5.0 is signed with allow-unsigned-executable-memory (OrcaSlicer
# #16203, 2026-10-07), which lets V8 compile on Apple Silicon under the hardened runtime:
# a 40,000-face Full build took 2.7 s in Orca with it, 12.9 s without. Nightlies built
# before that change (every 2.5 tag has it) refuse that memory and V8 dies with SIGTRAP (the first Orca spike), taking Orca
# with it. Orca can't be asked its version while plugins load (app_info is UI-thread only),
# but app_info itself arrived three days after the entitlement (#16324, 2026-10-10): a build
# that has it has the entitlement. Other platforms always JIT (host_engine).
_JIT_OK = hasattr(getattr(orca, "host", None), "app_info")


def _engine_ctx():
    """One V8 context per process (loading the engine costs ~3 ms).

    Started at module load (see the bottom of this section), because Orca's audit
    hook is off while plugins load but gates every file open during slicing, and V8
    reads its ICU data file when it starts.
    """
    if ENGINE_JS.startswith("__FINS_ENGINE"):
        raise RuntimeError("fin engine bundle missing -- run plugins/orca/build.py")
    return host_engine(ENGINE_JS, jit=_JIT_OK)


if not ENGINE_JS.startswith("__FINS_ENGINE"):
    try:
        _engine_ctx()
    except Exception:  # pragma: no cover - retried (and reported) on first slice
        pass


def compute_fins(soup, layer_height, cfg, nozzle=None, levels=None):
    """Run the printfins.com engine on a posed part.

    soup: (M,3,3) float64 triangles, mm, in whatever frame the caller likes.
    nozzle: the part's nozzle diameter (mm), which sizes the walls and tines; None = 0.4.
    levels: Orca's layer boundaries for this part (layer_levels), or None for the
    engine's uniform grid of layer_height.
    Returns (fins (K,3,3) float64 in the SAME frame as `soup`, stats dict).
    """
    fins, stats, _ = compute_fins_steps(soup, layer_height, cfg, nozzle, levels)
    return fins, stats


def compute_fins_steps(soup, layer_height, cfg, nozzle=None, levels=None):
    """compute_fins, plus the counterbore steps inject_fins takes off the part's
    slices (Bridge counterbores), in soup's frame: host_compute_steps."""
    ctx = _engine_ctx()
    return host_compute_steps(ctx, soup, engine_options(ctx, cfg, layer_height, nozzle, levels))


# __FINCACHE__ (build.py inlines plugins/orca/src/fincache.py here)

_FIN_CACHE = FinCache()


def build_fins(soup, layer_height, cfg, nozzle, log, levels=None):
    """compute_fins + the report line, from the cache when this part (anywhere on the
    plate, same way up) was built with these exact options (layers included) before.

    soup: the part, bottom at z = 0. Returns (fins in soup's frame, stats, report,
    the counterbore steps in soup's frame).
    The engine always runs on the part moved to its footprint corner, hit or miss, so a
    hit is byte-identical to a miss for a part left in place. log gets fin_cache = hit / miss."""
    ctx = _engine_ctx()
    options = engine_options(ctx, cfg, layer_height, nozzle, levels)   # raises on a bad config, as ever
    norm, origin = normalize_soup(soup)
    key = fin_cache_key(norm, options, VERSION)
    t0 = time.time()
    hit = _FIN_CACHE.get(key)
    if hit is None:
        fins, stats, steps = compute_fins_steps(norm, layer_height, cfg, nozzle, levels)
        extra = {}
        report = host_report(stats) + tilt_hint(norm, layer_height, cfg, nozzle, stats, extra, levels)
        # a tilt hint that failed is not kept: the next slice tries it again
        kept = "tilt_error" not in extra and _FIN_CACHE.put(
            key, {"fins": np.array(fins), "stats": copy.deepcopy(stats), "report": report, "extra": copy.deepcopy(extra),
                  "steps": [{k: copy.deepcopy(v) for k, v in c.items() if k != "triangles"} for c in steps]})
        log["fin_cache"] = "miss" if kept else "miss (not kept)"
        log.update(extra)
        log["fin_cache_entries"] = len(_FIN_CACHE)
    else:
        fins, stats, report, steps = hit["fins"], hit["stats"], hit["report"], hit["steps"]
        log["fin_cache"] = "hit"
        log["fin_cache_entries"] = len(_FIN_CACHE)
        log.update(hit["extra"])
    log["fin_build_seconds"] = round(time.time() - t0, 4)
    origin = np.asarray(origin, dtype=np.float64)
    # the plan outlines are what a slice takes off (the solids are for mesh hosts)
    moved = [{"z0": c["z0"] + origin[2], "z1": c["z1"] + origin[2], "outline": c["outline"] + origin[:2]}
             for c in steps]
    return np.asarray(fins) + origin, stats, report, moved


def tilt_hint(soup, layer_height, cfg, nozzle, stats, log, levels=None):
    """'; tilting it 40° toward the back (+Y) leaves none of them (Lay on face)' for the
    report when this pose left overhangs too shallow for a fin (#477), else ''.
    Orca can't rotate a part from a plugin, so the hint names the pose for Orca's
    rotate or Lay on face tool. Checking a pose costs a fin build, so it runs only when
    something was left bare, and a failure here never costs the fins. Each pose is
    built with the same options as the fins, Orca's layers included (past the part's
    top the engine repeats the top layer's height)."""
    unserved = stats.get("unserved") or 0
    if not unserved:
        return ""
    t0 = time.time()
    try:
        ctx = _engine_ctx()
        hint = host_tilt(ctx, soup, engine_options(ctx, cfg, layer_height, nozzle, levels), unserved,
                         stats.get("floating") or 0)
    except Exception as e:
        log["tilt_error"] = f"{type(e).__name__}: {e}"
        return ""
    log["tilt"] = hint
    log["tilt_seconds"] = round(time.time() - t0, 3)
    return f"; {tilt_words(hint)} (Lay on face, F)" if hint else ""


def engine_options(ctx, cfg, layer_height, nozzle=None, levels=None):
    """The plugin config -> checked engine options (raises ValueError on a bad key or
    value). Layer height and nozzle are always the slice's own (options.json
    hostSupplied); a nozzle of None leaves the engine's 0.4. levels, Orca's layer
    boundaries (layer_levels), go to the engine as they are: they are no dialog
    setting, so the config can't set them (host_options refuses the key)."""
    values = {k: v for k, v in cfg.items() if k not in _DEFAULTS}
    schema = host_schema(ctx, HOST)
    # an option only some hosts show (options.json hosts) is off in the engine for every
    # other host, so this one sends its default when the config doesn't say: Bridge
    # counterbores is on, as on the site, and inject_fins takes the steps off
    for o in schema["options"]:
        if "hosts" in o:
            values.setdefault(o["key"], o["default"])
    # hand-written JSON says 1 / 0 (or "1" / "0") for on / off
    for o in schema["options"]:
        v = values.get(o["key"])
        if o["type"] == "bool" and not isinstance(v, bool) and str(v).strip() in ("0", "1"):
            values[o["key"]] = str(v).strip() == "1"
    for old, new in _ALIASES.items():
        if old in values:
            values.setdefault(new, values[old])
            del values[old]
    bed_pad = values.pop("bed_pad", True)
    if bed_pad is False or str(bed_pad).strip().lower() in ("0", "false", "no", "off"):
        values.setdefault("padStyle", "off")
    if "layerHeight" in values:
        raise ValueError("layerHeight is Orca's own layer height: remove it from the plugin config")
    values["layerHeight"] = float(layer_height)
    if "nozzle" in values:
        raise ValueError("nozzle is Orca's own nozzle diameter: remove it from the plugin config")
    if nozzle:
        values["nozzle"] = float(nozzle)
    options = host_options(ctx, values, HOST)
    if levels is not None:
        options["levels"] = [float(z) for z in levels]
    return options


def _nozzle(print_object, ctx=None):
    """The nozzle (mm) that prints this object's walls, from Orca's printer settings
    ("0.4,0.6" or a list, one per extruder; wall_filament picks, 1-based). None
    when Orca doesn't say, which keeps the engine's 0.4."""
    def val(key):
        for src in (print_object, ctx):
            try:
                v = src.config_value(key) if src is not None else None
            except Exception:
                v = None
            if v not in (None, ""):
                return v
        return None
    raw = val("nozzle_diameter")
    if raw is None:
        return None
    sizes = list(raw) if isinstance(raw, (list, tuple)) else str(raw).split(",")
    try:
        sizes = [float(s) for s in sizes]
        idx = max(0, int(val("wall_filament") or 1) - 1)
    except (TypeError, ValueError):
        return None
    if not sizes:
        return None
    size = sizes[min(idx, len(sizes) - 1)]
    return size if size > 0 else None


def layer_levels(print_object, layer_height):
    """The z of every layer boundary Orca slices this object on, from 0 at the object's
    bottom (the frame inject_fins hands the engine), for the engine's `levels`: each
    tine then fills one of Orca's real layers, whatever the first layer height or a
    variable or adaptive layer height profile.

    A layer's top is its print_z less the z under the object's first layer (a raft,
    if any): slice_z is no use here, since Z anti-aliasing moves it off the layer's
    middle. Rounded to 1e-6 mm, so the float noise of print_z - height doesn't make
    two boundaries of one. None when the layers are the uniform grid of layer_height
    from 0 (the engine's own grid gives the same tines, and the fins and the cache key
    stay what they always were), or when the layers don't read as a rising stack."""
    bounds = _orca_bounds(print_object)
    return None if bounds is None or _uniform(bounds, layer_height) else bounds


def _orca_bounds(print_object):
    """Every layer boundary of print_object, from 0 (layer_levels); None when the
    layers don't read as a rising stack."""
    try:
        layers = list(print_object.layers())
        if not layers:
            return None
        base = float(layers[0].print_z) - float(layers[0].height)
        levels = [0.0] + [round(float(L.print_z) - base, 6) for L in layers]
    except (AttributeError, TypeError, ValueError):
        return None
    if any(not (b > a) for a, b in zip(levels, levels[1:])):
        return None
    return levels


def _uniform(levels, layer_height):
    """Whether levels are the uniform grid of layer_height from 0."""
    h = float(layer_height)
    return all(abs(z - i * h) < 1e-6 for i, z in enumerate(levels))


def _levels_note(levels):
    """What the log says about the layers the fins were built on."""
    if levels is None:
        return "grid"
    hs = [b - a for a, b in zip(levels, levels[1:])]
    return {"layers": len(hs), "first": round(hs[0], 6), "thinnest": round(min(hs), 6),
            "thickest": round(max(hs), 6)}


# ---------------------------------------------------------------------------------
# Mesh -> per-layer polygons
# ---------------------------------------------------------------------------------
# split_shells() -> slice_soup() per layer -> group_loops() into outers with holes
# __SUPPORTFINS_SLICE__ (build.py inlines plugins/shared/py/supportfins_slice.py here)


# ---------------------------------------------------------------------------------
# Print frame -> Orca's slice frame
# ---------------------------------------------------------------------------------
class SliceFrame:
    """Affine map from the print-frame (mm, object bottom at z=0) to slice coords.

    Orca slices each object in its own XY frame, in scaled integer units, and does
    not expose the centring offset directly. PrintObject.bounding_box() does give
    the sliced footprint in that frame, so we calibrate: the posed part's XY
    bounding box (mm) must land exactly on it. That also absorbs XY shrinkage
    compensation, which Orca applies as a scale in the object transform.
    """

    def __init__(self, part_xy_min, part_xy_max, slice_bbox, unit):
        (bx0, by0, bx1, by1) = slice_bbox
        w_mm = part_xy_max - part_xy_min
        if w_mm[0] <= 0 or w_mm[1] <= 0:
            raise ValueError("degenerate part footprint")
        self.sx = (bx1 - bx0) / w_mm[0]
        self.sy = (by1 - by0) / w_mm[1]
        self.tx = bx0 - part_xy_min[0] * self.sx
        self.ty = by0 - part_xy_min[1] * self.sy
        nominal = 1.0 / unit
        # Shrinkage compensation is a few percent at most. Anything else means the
        # bbox isn't the footprint we think it is -- refuse rather than misplace fins.
        for s in (self.sx, self.sy):
            if not (0.9 * nominal < s < 1.1 * nominal):
                raise ValueError(f"slice frame calibration off: scale {s:.1f} vs nominal {nominal:.1f}")

    def to_scaled(self, loop):
        out = np.empty((len(loop), 2), dtype=np.int64)
        out[:, 0] = np.rint(loop[:, 0] * self.sx + self.tx)
        out[:, 1] = np.rint(loop[:, 1] * self.sy + self.ty)
        return out


# ---------------------------------------------------------------------------------
# Orca glue
# ---------------------------------------------------------------------------------
def _cfg(self):
    try:
        src = json.loads(self.get_config() or "{}")
    except (AttributeError, TypeError, ValueError):
        src = {}
    if not isinstance(src, dict):
        src = {}
    return {**_DEFAULTS, **src}   # unknown keys are kept: the engine refuses them by name


def config_page_html(schema):
    """CONFIG_PAGE with the schema and the plugin's defaults filled in. "<" is escaped so
    no text in them can close the page's <script> early."""
    data = json.dumps({"schema": schema, "defaults": _DEFAULTS}).replace("<", "\\u003c")
    token = "window.SF_DATA = __SF_DATA__;"
    if CONFIG_PAGE.count(token) != 1:
        raise ValueError("settings page: data marker not found exactly once")
    return CONFIG_PAGE.replace(token, f"window.SF_DATA = {data};")


def _truthy(v):
    return str(v).strip().lower() in ("1", "true", "yes", "on")


def posed_part_soup(print_object):
    """The part as Orca slices it: model-part volumes through the object->print
    transform, as (M,3,3) float64. Modifiers, negative volumes and support
    enforcers/blockers are not part of the solid and are skipped."""
    mo = print_object.model_object()
    trafo = np.asarray(print_object.trafo(), dtype=np.float64)
    chunks = []
    for vol in mo.volumes():
        if not vol.is_model_part():
            continue
        mesh = vol.mesh()
        V = np.asarray(mesh.vertices(), dtype=np.float64)
        T = np.asarray(mesh.triangles(), dtype=np.int64)
        if len(T) == 0:
            continue
        M = trafo @ np.asarray(vol.matrix(), dtype=np.float64)
        Vh = V @ M[:3, :3].T + M[:3, 3]
        tris = Vh[T]
        if np.linalg.det(M[:3, :3]) < 0:
            # A mirrored part flips every triangle's winding; the engine reads
            # overhangs from face normals, so restore outward-facing order.
            tris = tris[:, [0, 2, 1], :]
        chunks.append(tris)
    if not chunks:
        return np.empty((0, 3, 3))
    return np.concatenate(chunks, axis=0)


def _elephant_foot(print_object):
    """(compensation mm, layers) as Orca will apply it; 0 when printing on a raft."""
    def num(key, cast, default):
        try:
            v = print_object.config_value(key)
            return cast(v) if v not in (None, "") else default
        except (TypeError, ValueError):
            return default
    if num("raft_layers", int, 0) > 0:
        return 0.0, 0
    return max(0.0, num("elefant_foot_compensation", float, 0.0)), max(1, num("elefant_foot_compensation_layers", int, 1))


def _shrink_keep_thin(expolys, delta_scaled):
    """Inward offset for elephant-foot compensation. A thin fin wall that would lose
    most of its width keeps its original outline -- Orca's own compensation also
    protects features below a minimum width rather than erasing them."""
    if delta_scaled <= 0:
        return expolys
    out = []
    for e in expolys:
        shrunk = e.offset(-delta_scaled)
        kept = sum(x.area() for x in shrunk)
        out.extend(shrunk if kept >= 0.5 * e.area() else [e])
    return out


def _bbox_overlap(a, b):
    return not (a[2] < b[0] or b[2] < a[0] or a[3] < b[1] or b[3] < a[1])


def _expoly_bbox(e):
    c = np.asarray(e.contour.as_array())
    return (c[:, 0].min(), c[:, 1].min(), c[:, 0].max(), c[:, 1].max())


def add_fins_to_layer(layer, fin_expolys):
    """Merge fin ExPolygons into the layer's first region, unioning with any part
    slice they overlap (tines are meant to fuse), then re-derive the islands."""
    regions = layer.regions()
    if not regions or not fin_expolys:
        return 0
    region = regions[0]
    existing = [(s.surface_type, s.expolygon) for s in region.slices.surfaces]
    # Copy: set()/append() below invalidate references into the live collection.
    existing = [(t, orca.host.ExPolygon(e.contour, list(e.holes))) for t, e in existing]
    boxes = [_expoly_bbox(e) for _, e in existing]
    added = 0
    for fin in fin_expolys:
        merged, mtype, mbox = fin, orca.host.SurfaceType.stInternal, _expoly_bbox(fin)
        keep, keep_boxes = [], []
        for (t, e), bb in zip(existing, boxes):
            if _bbox_overlap(bb, mbox):
                u = merged.union_ex(e)
                if len(u) == 1:          # they really overlapped: fuse, keep the part's type
                    merged, mtype, mbox = u[0], t, _expoly_bbox(u[0])
                    continue
            keep.append((t, e))
            keep_boxes.append(bb)
        existing, boxes = keep + [(mtype, merged)], keep_boxes + [mbox]
        added += 1
    by_type = {}
    for t, e in existing:
        by_type.setdefault(t, []).append(e)
    items = list(by_type.items())
    region.slices.set(items[0][1], items[0][0])
    for t, es in items[1:]:
        region.slices.append(es, t)
    layer.make_slices()
    return added


def _set_surfaces(region, surfaces):
    """Put (surface type, ExPolygon) pairs back as the region's slices."""
    by_type = {}
    for t, e in surfaces:
        by_type.setdefault(t, []).append(e)
    items = list(by_type.items())
    region.slices.set(items[0][1], items[0][0])
    for t, es in items[1:]:
        region.slices.append(es, t)


def plan_layer_cut(layer, cutters):
    """What taking the cutter ExPolygons (counterbore steps) off every region's slices
    of the layer leaves, without changing it yet: [(region, [(surface type, ExPolygon)])]
    for the regions that change (an empty list: the cutters take all of it), and the
    area each cutter takes, in scaled units squared."""
    boxes = [_expoly_bbox(c) for c in cutters]
    took = [0.0] * len(cutters)
    plan = []
    for region in layer.regions():
        existing = [(s.surface_type, orca.host.ExPolygon(s.expolygon.contour, list(s.expolygon.holes)))
                    for s in region.slices.surfaces]
        out, changed = [], False
        for t, e in existing:
            pieces, eb = [e], _expoly_bbox(e)
            for k, (c, cb) in enumerate(zip(cutters, boxes)):
                if _bbox_overlap(eb, cb):
                    before = sum(p.area() for p in pieces)
                    pieces = [q for p in pieces for q in p.diff_ex(c)]
                    lost = before - sum(q.area() for q in pieces)
                    if lost > 0:
                        took[k] += lost
                        changed = True
            out.extend((t, q) for q in pieces)
        if changed:
            plan.append((region, out))
    return plan, took


def apply_layer_cut(layer, plan):
    """Put plan_layer_cut's slices in, then re-derive the islands."""
    for region, out in plan:
        if out:
            _set_surfaces(region, out)
        else:   # all of it inside the steps
            region.slices.set([], orca.host.SurfaceType.stInternal)
    layer.make_slices()


def take_off_steps(print_object, steps, frame, unit, log, bounds=None):
    """Bridge counterbores: each step's outline comes off the part's slices on its one
    layer, the layer whose top is the step's z1 (the engine was given Orca's own
    layers), so the slot and the rectangle print as bridges. By the layer's top, not
    its slice_z: a ceiling on a layer's middle is sliced there, and that layer is
    still under it. bounds: _orca_bounds, the layers' tops in the part's frame; without
    them a layer's top is its slice_z plus half its height.
    Every cut is worked out before any layer changes, so a failure leaves the layers as
    they were (raised, for the caller to report). Returns how many pieces took nothing
    off any layer."""
    layers = list(print_object.layers())
    from_bounds = bounds is not None and len(bounds) == len(layers) + 1
    tops = bounds[1:] if from_bounds else [float(L.slice_z) + float(L.height) / 2 for L in layers]
    log["counterbore_steps"] = [[round(c["z0"], 4), round(c["z1"], 4)] for c in steps]
    log["counterbore_tops"] = "layers" if from_bounds else "slice_z + height/2"
    reached = [0.0] * len(steps)
    plans = []
    for layer, top in zip(layers, tops):
        on = [i for i, c in enumerate(steps) if abs(top - c["z1"]) < 1e-4]
        if not on:
            continue
        cutters = [orca.host.ExPolygon(frame.to_scaled(steps[i]["outline"])) for i in on]
        plan, took = plan_layer_cut(layer, cutters)
        for i, a in zip(on, took):
            reached[i] += a
        if plan:
            plans.append((layer, plan, round(sum(took) * unit * unit, 4)))
    log["counterbore_layers"] = []
    for layer, plan, area in plans:
        apply_layer_cut(layer, plan)
        log["counterbore_layers"].append([round(float(layer.slice_z), 4), area])
    return sum(1 for a in reached if a <= 0)


def inject_fins(print_object, cfg, layer_height, unit, log=None, nozzle=None):
    """Compute fins for one PrintObject and add them to its layers. Returns a
    short human-readable result string. If `log` is a dict it is filled with
    diagnostics (frame calibration, per-layer fin area) for the spike."""
    log = {} if log is None else log
    soup = posed_part_soup(print_object)
    if len(soup) == 0:
        return "no model-part volumes"
    zmin = soup[:, :, 2].min()
    soup = soup - np.array([0.0, 0.0, zmin])       # object bottom at z = 0, like slice_z
    # Orca's own layer boundaries, in that frame: a first layer of another height or a
    # variable layer height puts them off the uniform grid, and a tine on the grid would
    # straddle one and print as two thin beads
    bounds = _orca_bounds(print_object)
    levels = None if bounds is None or _uniform(bounds, layer_height) else bounds
    # "unread": the layers didn't read as a stack, so the fins fell back to the grid
    log["levels"] = "unread" if bounds is None else _levels_note(levels)
    fins, stats, report, steps = build_fins(soup, layer_height, cfg, nozzle, log, levels)
    if len(fins) == 0 and not steps:
        # Quality first: no fins can still mean overhangs left bare, so say so.
        bare = (stats.get("unserved") or stats.get("floating") or stats.get("smallHoleRegions")
                or stats.get("fullBare") or stats.get("fullCapped"))
        log["attention"] = _attention(stats)
        return report if bare else "no fins needed"
    pts = soup.reshape(-1, 3)
    bbox = print_object.bounding_box()
    frame = SliceFrame(pts[:, :2].min(axis=0), pts[:, :2].max(axis=0), bbox, unit)
    log.update({
        "part_faces": int(len(soup)), "part_size_mm": (pts.max(axis=0) - pts.min(axis=0)).round(4).tolist(),
        "slice_bbox_scaled": list(bbox), "unit": unit,
        "frame_scale": [frame.sx, frame.sy], "frame_scale_vs_nominal": [frame.sx * unit, frame.sy * unit],
        "engine": stats, "fin_triangles": int(len(fins)), "layers": [],
    })
    shells = split_shells(fins)
    shell_z = [(sh[:, :, 2].min(), sh[:, :, 2].max()) for sh in shells]
    efc_mm, efc_layers = _elephant_foot(print_object)
    log["elephant_foot"] = [efc_mm, efc_layers]
    touched = 0
    for layer_id, layer in enumerate(print_object.layers()):
        z = float(layer.slice_z)
        expolys = []
        for sh, (z0, z1) in zip(shells, shell_z):
            if z < z0 or z > z1:
                continue
            for outer, holes in group_loops(slice_soup(sh, z)):
                expolys.append(orca.host.ExPolygon(frame.to_scaled(outer),
                                                   [frame.to_scaled(h) for h in holes]))
        if expolys and efc_mm > 0 and layer_id < efc_layers:
            # Orca shrinks the first layer(s) by the elephant-foot compensation at
            # slice time, BEFORE our hook runs, so the part is already compensated and
            # the fins are not. Match it (measured in an Orca 2.5 nightly: without this the first
            # layer of a finned STL and of the plugin differ by the 0.1 mm EFC).
            shrink = efc_mm - (efc_mm / efc_layers) * layer_id
            expolys = _shrink_keep_thin(expolys, int(round(shrink / unit)))
        if expolys and add_fins_to_layer(layer, expolys):
            touched += 1
            log["layers"].append([round(z, 4), round(sum(e.area() for e in expolys) * unit * unit, 4)])
    log["layers_touched"] = touched
    if touched:   # for the off-the-plate warning; never costs the fins
        try:
            _OFF_PLATE.record(print_object, soup, fins)
        except Exception as e:
            log["off_plate_error"] = f"{type(e).__name__}: {e}"
    missed = 0
    if steps:
        try:
            missed = take_off_steps(print_object, steps, frame, unit, log, bounds)
        except Exception as e:   # nothing cut (worked out first); the fins are in
            log["counterbore_error"] = f"{type(e).__name__}: {e}"
            missed = len(steps)
    log["attention"] = _attention(stats, touched if len(fins) else None)
    if len(fins) and touched == 0:   # placed, but no layer took them: the overhangs are still bare
        report += "; none of it reached a layer, so nothing was added (see support_fins_log.jsonl)"
    if missed:   # the ring has no fins under it: say so, never print it bare quietly
        log["attention"] = True
        what = ("the counterbore steps could not be cut" if "counterbore_error" in log
                else f"{missed} counterbore step{'s' if missed != 1 else ''} took nothing off any layer")
        report += (f"; {what}, so the ring prints with nothing under it "
                   "(turn Bridge counterbores off; see support_fins_log.jsonl)")
    return report


# ---------------------------------------------------------------------------------
# Why a part got no fins
# ---------------------------------------------------------------------------------
# __NO_FINS__ (build.py inlines src/no_fins.py here)


# ---------------------------------------------------------------------------------
# Fins past the edge of the plate
# ---------------------------------------------------------------------------------
# __OFF_PLATE__ (build.py inlines src/off_plate.py here)


def check_off_plate(print_):
    """Hold a warning for any part whose fins reach past the plate. Never fails the slice."""
    try:
        _, entry = _OFF_PLATE.check(print_, posed_part_soup)
    except Exception as e:
        entry = {"off_plate_error": f"{type(e).__name__}: {e}"}
    if entry:
        _write_log({**entry, "time": time.time(), "version": VERSION})


class SupportFinsSlicing(orca.slicing.SlicingPipelineCapabilityBase):
    def get_name(self):
        return "Support Fins"

    def on_load(self):
        """Keep the loaded capability: the turn-on action reads the plugin's settings through
        it, since Orca hands each capability only its own config."""
        global _SLICING
        _SLICING = self

    def get_default_config(self):
        return dict(_DEFAULTS)

    def has_config_ui(self):
        """Orca's Plugins dialog shows the settings page (#477) instead of the JSON editor."""
        return not CONFIG_PAGE.startswith("__SF_CONFIG")

    def get_config_ui(self):
        """The settings page, built from the engine's own options.json: the site's controls,
        so a setting added to the site shows up here too. An empty answer makes Orca fall
        back to its JSON editor, so a page that can't be built never locks the config."""
        try:
            return config_page_html(host_schema(_engine_ctx(), HOST))
        except Exception:
            return ""

    def execute(self, ctx):
        if ctx.step == getattr(orca.slicing.Step, "psSkirtBrim", None):   # after every slice and move
            if _truthy(_cfg(self)["enabled"]) and np is not None:
                check_off_plate(ctx.print)
            return orca.ExecutionResult.success()
        slicing = ctx.step == orca.slicing.Step.posSlice
        if ctx.object is None or not (slicing or ctx.step == orca.slicing.Step.posSupportMaterial):
            return orca.ExecutionResult.success()
        cfg = _cfg(self)
        po = ctx.object
        if slicing:   # whatever fins it had are gone with its old slice
            _safe(lambda: _OFF_PLATE.clear(po, posed_part_soup))
        else:
            _safe(lambda: _OFF_PLATE.supports_step(po))
        if not _truthy(cfg["enabled"]):
            return orca.ExecutionResult.success("Support Fins: disabled in plugin config" if slicing else "")
        if np is None:   # before the supports: turning those off would not bring fins
            if not slicing:
                return orca.ExecutionResult.success()
            _NO_FINS.numpy_missing()
            _write_log({"error": f"numpy did not load: {_NUMPY_ERROR}", "time": time.time(), "version": VERSION})
            return orca.ExecutionResult.failure(orca.PluginResult.RecoverableError,
                                                f"Support Fins needs numpy, which did not load ({_NUMPY_ERROR})")
        part, name = _safe(lambda: po.model_object().id()), _part_name(po)
        supports = _truthy(po.config_value("enable_support"))
        skip = supports and cfg["apply_to"] != "all"
        if not slicing:
            if cfg["apply_to"] != "all":   # else supports don't keep fins away
                _NO_FINS.supports_step(part, name, supports)
            return orca.ExecutionResult.success()
        if skip:
            _NO_FINS.skipped(part, name)
            return orca.ExecutionResult.success("Support Fins: skipped (Orca supports are on for this part)")
        _NO_FINS.sliced(part)
        try:
            lh = float(po.config_value("layer_height") or ctx.config_value("layer_height") or 0.2)
        except (TypeError, ValueError):
            lh = 0.2
        nozzle = _nozzle(po, ctx)
        log = {"object_id": _safe(lambda: po.id()), "layer_height": lh, "nozzle": nozzle, "started": time.time(),
               "version": VERSION}
        if _NUMPY_MA_ERROR:
            log["numpy_ma_at_load"] = _NUMPY_MA_ERROR
        try:
            msg = inject_fins(po, cfg, lh, orca.slicing.unscale(1), log, nozzle=nozzle)
        except Exception as e:  # never break a slice over fins; report and carry on
            log["error"] = f"{type(e).__name__}: {e}"
            _write_log(log)
            # a config the engine refused says so in its own words; anything else is a bug
            why = str(e) if isinstance(e, ValueError) else f"{type(e).__name__}: {e}"
            # Orca only logs a RecoverableError, so without this the slice goes on with
            # no fins and nothing on screen says why
            _note(po, f"no fins added: {why}", "error")
            return orca.ExecutionResult.failure(orca.PluginResult.RecoverableError,
                                                f"Support Fins: {why}")
        log["result"] = msg
        log["seconds"] = round(time.time() - log["started"], 3)
        _write_log(log)
        if msg != "no fins needed":   # not worth a notification on every re-slice
            _note(po, msg, "warning" if log.get("attention") else "info")
        return orca.ExecutionResult.success(f"Support Fins: {msg}")

    def on_lifecycle_event(self, event, ctx):
        """Show the slice's results in Orca (#477). Orca only logs a pipeline hook's
        message, and a UI call from the hook itself can deadlock (it runs on the slicing
        worker, which the UI thread may be waiting on). So execute() keeps each part's
        result, and they are shown together when the slicing job completes: Orca fires
        SlicingJobComplete from its slice-finished handler on the UI thread."""
        entry = {}
        try:
            ev = getattr(orca, "LifecycleEvent", None)
            if ev is None:
                return
            if event == ev.SliceStarted:
                dropped = _take_notes()   # a fresh slice: drop anything a cancelled one left
                if dropped:
                    entry = {"lifecycle": "SliceStarted", "dropped": len(dropped)}
            elif event == ev.SlicingJobComplete:
                notes = _take_notes()
                entry = {"lifecycle": "SlicingJobComplete", "code": str(getattr(ctx, "code", "")),
                         "notes": len(notes)}
                code = getattr(orca, "LifecycleEvtCode", None)
                if code is not None and ctx.code != code.Ok:
                    # cancelled: say nothing. Failed for another reason: a part that got
                    # no fins still says why, the rest wait for a slice that finishes
                    notes = [n for n in notes if n[2] == "error"] if ctx.code == code.Error else []
                why, shown, plate = [], None, []
                if not _truthy(_cfg(self)["enabled"]):
                    _NO_FINS.drop()
                    _OFF_PLATE.drop()
                elif code is None or ctx.code in (code.Ok, code.Error):
                    ids = _part_ids()
                    why, shown = _NO_FINS.lines(finished=code is None or ctx.code == code.Ok, on_plates=ids)
                    # psSkirtBrim isn't rerun by the next slice, so these are held past a
                    # cancel, and shown with Orca's own error
                    plate = [(None, line, "warning") for line in _OFF_PLATE.take(ids)]
                if why or plate or notes:
                    _show_notes(why + plate + notes)
                    entry["shown"] = len(why) + len(plate) + len(notes)
                    if why:
                        entry["why"] = [text for _, text, _ in why]
                        shown()
        except Exception as e:  # never break Orca over a notification; say why in the log
            entry["error"] = f"{type(e).__name__}: {e}"
        if entry:
            entry.update({"time": time.time(), "version": VERSION})
            _write_log(entry)
        self._tell_if_not_on(event, ctx)

    def _tell_if_not_on(self, event, ctx):
        """A preset that doesn't list us runs none of execute(), so it is said here: when a
        part is added, or after a finished slice (src/not_on.py)."""
        entry = {}
        try:
            ev = getattr(orca, "LifecycleEvent", None)
            if ev is None:
                return
            code = getattr(orca, "LifecycleEvtCode", None)
            if event == ev.ObjectAdded or (event == ev.SlicingJobComplete and (code is None or ctx.code == code.Ok)):
                name = say_not_on(_cfg(self))
                if name:
                    entry = {"notice": "not on", "preset": name}
        except Exception as e:
            entry = {"notice_error": f"{type(e).__name__}: {e}"}
        if entry:
            entry.update({"time": time.time(), "version": VERSION})
            _write_log(entry)


# Results kept for the notification shown when slicing completes (see on_lifecycle_event).
# execute() runs on the slicing worker, the event on the UI thread.
_NOTES = []
_NOTES_LOCK = threading.Lock()
_NOTE_LINES = 6   # one line per part; more than this and the rest are counted


def _part_ids():
    """The ids of the parts in the open project (UI thread only), None if Orca can't say."""
    return _safe(lambda: {o.id() for o in orca.host.model().objects()})


def _part_name(print_object):
    return _safe(lambda: print_object.model_object().name) or "part"


def _note(print_object, text, level):
    name = _part_name(print_object)
    with _NOTES_LOCK:
        _NOTES.append((name, text, level))


def _take_notes():
    with _NOTES_LOCK:
        notes = list(_NOTES)
        _NOTES.clear()
    return notes


def notification_text(notes):
    """One line per part: 'Support Fins, <part>: <result>'. Past _NOTE_LINES, the rest
    are counted and left to the log. Notes about no one part (name None: _NO_FINS) come
    first and are never counted out."""
    lines = [f"Support Fins: {text}" for name, text, _ in notes if name is None]
    notes = [n for n in notes if n[0] is not None]
    lines += [f"Support Fins, {name}: {text}" for name, text, _ in notes[:_NOTE_LINES]]
    rest = len(notes) - _NOTE_LINES
    if rest > 0:
        lines.append(f"... and {rest} more part{'' if rest == 1 else 's'} (see support_fins_log.jsonl)")
    return "\n".join(lines)


def notification_level(notes):
    """The worst result picks the level: an error (no fins) > something left bare > info.
    Orca fades a Regular notification after 10 s, easy to miss; Important stays 20 s
    with an icon. Warnings stay until closed (NotificationManager.hpp)."""
    levels = {lvl for _, _, lvl in notes}
    return ("SeriousWarningNotificationLevel" if "error" in levels else
            "WarningNotificationLevel" if "warning" in levels else "ImportantNotificationLevel")


def _show_notes(notes):
    ui = orca.host.ui
    ui.push_notification(getattr(ui.NotificationLevel, notification_level(notes)), notification_text(notes))


def _attention(stats, touched=None):
    """Whether a result needs the user to look: overhangs left bare (Full coverage's
    leftover red included), findings for the slicer, or fins that reached no layer. Small-hole ceilings are left for bridging by
    design, so host_report names them but they don't make a warning on their own."""
    return bool(stats.get("unserved") or stats.get("floating")
                or stats.get("fullBare") or stats.get("fullCapped")
                or stats.get("supportFindings") or stats.get("supportCheck") in ("incomplete", "unavailable")
                or touched == 0)


def _safe(fn):
    try:
        return fn()
    except Exception:
        return None


_LOG_MAX = 1_000_000   # bytes; past this the log becomes support_fins_log.old.jsonl
_LOG_LOCK = threading.Lock()   # the slicing worker and the UI thread both write


def _write_log(entry):
    """Append one JSON line per sliced object to support_fins_log.jsonl next to the
    plugin. Past _LOG_MAX the file is set aside as support_fins_log.old.jsonl, replacing
    the one before it, so the two together stay near 2 MB. Best effort -- never fails the slice."""
    try:
        path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "support_fins_log.jsonl")
        with _LOG_LOCK:
            try:
                if os.path.getsize(path) >= _LOG_MAX:
                    os.replace(path, path[:-len(".jsonl")] + ".old.jsonl")
            except OSError:   # no log yet, or it is held open: append anyway
                pass
            with open(path, "a", encoding="utf-8") as f:
                f.write(json.dumps(entry, default=str) + "\n")
    except Exception:
        pass


# ---------------------------------------------------------------------------------
# Turn on / turn off, in Orca's Plugins dialog
# ---------------------------------------------------------------------------------
# __TURN_ON__ (build.py inlines src/turn_on.py here)


# ---------------------------------------------------------------------------------
# A preset that doesn't list us
# ---------------------------------------------------------------------------------
# __NOT_ON__ (build.py inlines src/not_on.py here)


_SLICING = None   # the loaded SupportFinsSlicing (its on_load)


def _run_action(action):
    settings = (_safe(lambda: _cfg(_SLICING)) if _SLICING else None) or dict(_DEFAULTS)

    def done(entry):
        remember_click(entry)
        _write_log({**entry, "time": time.time(), "version": VERSION})
    return run(action, settings, done)


class TurnOnSupportFins(orca.script.ScriptPluginCapabilityBase):
    def get_name(self):
        return "Turn on Support Fins"

    def execute(self):
        return _run_action(turn_on)


class TurnOffSupportFins(orca.script.ScriptPluginCapabilityBase):
    def get_name(self):
        return "Turn off Support Fins"

    def execute(self):
        return _run_action(turn_off)


@orca.plugin
class SupportFinsPlugin(orca.base):
    def register_capabilities(self):
        orca.register_capability(SupportFinsSlicing)
        orca.register_capability(TurnOnSupportFins)
        orca.register_capability(TurnOffSupportFins)
