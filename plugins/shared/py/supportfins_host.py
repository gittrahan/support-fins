"""Support Fins -- shared Python host for the plugins that run the engine in V8.

Every Python plugin that runs the website's engine in mini-racer (Orca today; Cura
and FreeCAD next) starts V8 and moves triangles across the same way, so that code
lives here once instead of in each plugin. Nothing here knows about fins: the
geometry is the bundle's (plugins/shared/bundle.py), and a plugin's own code only
reads the host's mesh and adds the result back.

    ctx = host_engine(ENGINE_JS)                  # once per process
    fins, stats = host_compute(ctx, soup, {"layerHeight": 0.2, "coverage": 0.5})
    options = host_options(ctx, dialog_values)    # a settings dialog's values (options.json)

How each plugin gets this file:
  Orca     inlined into the single-file plugin by plugins/orca/build.py
  others   copied next to the plugin by its build and imported

Needs numpy and mini-racer (py_mini_racer) in the host's Python.
"""
import atexit
import base64
import json
import math
import os
import sys

_host_ctx = None


def host_engine(js_source, vendor_dir=None, jit=None):
    """The one V8 context for this process, with the engine bundle loaded.

    js_source   the bundle's text (global SupportFinsEngine)
    vendor_dir  folder holding a vendored py_mini_racer/ package, for hosts that can't
                pip-install it (Cura). Under a PyInstaller app mini-racer looks for its
                library in sys._MEIPASS, the app's own bundle, and importlib.resources
                can't open files from a plugin folder there either (both seen in Cura
                5.13). Pointing _MEIPASS at vendor_dir while V8 starts fixes both.

    jit         None (default): V8 runs --jitless on macOS: mini-racer's JIT hits SIGTRAP
                there in a hardened app that refuses JIT memory (lessons from the first
                Orca spike). True: a host whose macOS app allows JIT (Blender is signed
                with com.apple.security.cs.allow-jit) keeps it -- jitless is ~25x slower
                on a big part (75k triangles: 80 s vs 3 s). Orca 2.5.0 and later
                pass True too (its app is signed for it; see support_fins_orca.py _JIT_OK).
    """
    global _host_ctx
    if _host_ctx is None:
        from py_mini_racer import MiniRacer, init_mini_racer
        flags = ["--single-threaded"]
        if sys.platform == "darwin" and not jit:
            flags.append("--jitless")
        missing = object()
        saved = getattr(sys, "_MEIPASS", missing)
        if vendor_dir is not None:
            sys._MEIPASS = os.fspath(vendor_dir)
        try:
            init_mini_racer(flags=flags, ignore_duplicate_init=True)
        finally:
            if vendor_dir is not None:
                if saved is missing:
                    del sys._MEIPASS
                else:
                    sys._MEIPASS = saved
        ctx = MiniRacer()
        ctx.eval(js_source)
        # mini-racer never tears V8 down by itself: without an explicit close(), the
        # interpreter hangs forever at exit (seen in pytest on macOS, any V8 flags).
        atexit.register(ctx.close)
        _host_ctx = ctx
    return _host_ctx


def host_compute(ctx, soup, options):
    """Run the engine on a posed part.

    soup     (M,3,3) triangles, mm, z up, in whatever frame the caller likes. Kept
             float64 on the way in: rounding to float32 can flip a borderline tine
             (plugins/shared/ENGINE-SENSITIVITY.md).
    options  engine options by their engine names (layerHeight, coverage, ...);
             anything left out takes the engine's default (fins_entry.js).
    Returns (fins (K,3,3) float64 in the SAME frame as `soup`, stats dict).
    """
    fins, stats, _, _, _ = host_compute_pieces(ctx, soup, options)
    return fins, stats


def host_compute_pieces(ctx, soup, options, with_steps=False):
    """host_compute, plus what each fin is, for hosts that show one object per fin.

    Returns (fins, stats, pieces, over_faces, small_faces):
      pieces      [{"id", "kind", "tines", "line", "ranges": [[first, end), ...]}]:
                  triangle ranges of `fins`; kind "prop" (a wall), "wedge", "sway",
                  "pad", ... Every triangle is in exactly one piece; "line" is seated,
                  None for the pad (fins_entry.js computeFins).
      over_faces  indices of faces of `soup` in the overhangs the engine supports
                  (the site paints them red)
      small_faces past the threshold in area-based slivers or small-hole ceilings
                  left for bridging (the site's amber after generation): show them
                  too -- an overhang nothing holds isn't hidden
    with_steps: also the counterbore steps (host_compute_steps), as a sixth item.
    """
    import numpy as np  # here, not at the top: Orca reports a failed numpy install itself
    raw = ctx.call("SupportFinsEngine.computeFinsB64", _soup_b64(soup), json.dumps(options))
    out = json.loads(raw)
    got = (_unseat(out), out["stats"], out["pieces"],
           np.array(out["overFaces"], dtype=np.int64), np.array(out["smallFaces"], dtype=np.int64))
    return got + (_steps(out),) if with_steps else got


def host_compute_steps(ctx, soup, options):
    """host_compute, plus the counterbore steps to take off the part (Bridge
    counterbores: options["bridgeCounterbores"], for a host that does take them off).

    Returns (fins, stats, steps): steps is a list, two per downward counterbore, of
      {"z0", "z1"     the heights the piece spans, soup's frame (mm)
       "outline"      (N,2) float64, its plan outline in soup's frame, counter-clockwise
       "triangles"}   (K,3,3) float64, the same piece as a closed solid, soup's frame
    A slicer host removes each outline from the part's slices between z0 and z1; a
    mesh host subtracts each solid. stats["counterbores"] counts the counterbores.
    """
    raw = ctx.call("SupportFinsEngine.computeFinsB64", _soup_b64(soup), json.dumps(options))
    out = json.loads(raw)
    return _unseat(out), out["stats"], _steps(out)


def _steps(out):
    """A computeFinsB64 result's counterbore steps, in the caller's frame."""
    import numpy as np
    off = np.array([out["offset"]["x"], out["offset"]["y"], out["offset"]["z"]], dtype=np.float64)
    return [{"z0": c["z0"] - off[2], "z1": c["z1"] - off[2],
             "outline": np.array(c["outline"], dtype=np.float64).reshape(-1, 2) - off[:2],
             "triangles": np.array(c["triangles"], dtype=np.float64).reshape(-1, 3, 3) - off}
            for c in out.get("counterbores", [])]


def host_tilt(ctx, soup, options, unserved, floating=0):
    """A tilt that leaves fewer overhangs too shallow for a fin (engine/tilt.js), or None.

    soup, options  as for host_compute, the pose the fins were built in
    unserved       host_compute's stats["unserved"] for that pose; 0 answers None at once
    floating       its stats["floating"]: a pose leaving more pieces held only by
                   supports isn't named
    Returns {"degrees", "down": [x, y, z] (the face to put on the plate, soup's frame),
    "phrase": "tilting it 40° toward the back (+Y)", "unserved": bare overhangs after}.
    Each pose it checks costs a fin build, so call it only when something was left bare.
    """
    if not unserved:
        return None
    return json.loads(ctx.call("SupportFinsEngine.tiltHintB64", _soup_b64(soup), json.dumps(options),
                               int(unserved), int(floating or 0)))


def tilt_words(hint):
    """host_tilt's answer as a clause for the report line."""
    left = hint["unserved"]
    return f"{hint['phrase']} leaves {'none' if left == 0 else left} of them"


def host_draw_wall(ctx, soup, a, b, options):
    """One hand-drawn wall from a to b (Draw mode; draw_entry.js drawWall).

    soup, options  as for host_compute (the same part and options as the fins next to it)
    a, b           the wall's ends, (x, y, z) in soup's frame -- where the clicks hit
    Returns (triangles (K,3,3) float64 in soup's frame, stats {length, height, tines,
    partAttached}),
    or (None, reason) when the engine can't build it -- the site's words, for the user.
    """
    ends = [[float(v) for v in p] for p in (a, b)]
    if not all(len(p) == 3 and all(math.isfinite(v) for v in p) for p in ends):
        raise ValueError(f"wall ends must be two finite (x, y, z) points, got {a!r}, {b!r}")
    raw = ctx.call("SupportFinsEngine.drawWallB64", _soup_b64(soup),
                   json.dumps(ends[0]), json.dumps(ends[1]), json.dumps(options))
    out = json.loads(raw)
    if not out["ok"]:
        return None, out["reason"]
    return _unseat(out), out["stats"]


def _soup_b64(soup):
    import numpy as np
    soup = np.ascontiguousarray(soup, dtype=np.float64)
    return base64.b64encode(soup.tobytes()).decode("ascii")


def _unseat(out):
    """The engine's seated float32 triangles, back in the caller's frame, float64."""
    import numpy as np
    seated = np.frombuffer(base64.b64decode(out["triangles"]), dtype=np.float32)
    seated = seated.astype(np.float64).reshape(-1, 3, 3)
    off = out["offset"]  # seated = input + offset
    return seated - np.array([off["x"], off["y"], off["z"]], dtype=np.float64)


def host_schema(ctx, host=None):
    """options.json, the settings a plugin dialog is built from (as bundled). host:
    the plugin's name, for an option only some hosts show (options.json hosts)."""
    if host is None:
        return json.loads(ctx.call("SupportFinsEngine.optionsSchemaJson"))
    return json.loads(ctx.call("SupportFinsEngine.optionsSchemaJson", host))


def host_options(ctx, values, host=None):
    """A dialog's {options.json key: value} -> engine options for host_compute.
    host: the plugin's name; an option only some hosts take (options.json hosts) is
    dropped for any other, whatever a saved config says.

    Always go through this rather than building the options by hand: it nests the
    sway keys, checks every value and refuses a bad one (a percent control sends
    value / 100; None or '' means the default). Raises on a bad value.
    """
    try:
        if host is None:
            return json.loads(ctx.call("SupportFinsEngine.optionsFromDialogJson", json.dumps(values)))
        return json.loads(ctx.call("SupportFinsEngine.optionsFromDialogJson", json.dumps(values), host))
    except Exception as e:
        raise ValueError(_js_message(e)) from None


def _js_message(e):
    """V8's error text carries the whole bundle's source after the message; keep only
    what the engine said ("coverage must be 0..1 ..."), which is what a user sees."""
    text = str(e)
    at = text.find("Error: ")
    return text[at + 7:].split("\n", 1)[0] if at >= 0 else text.split("\n", 1)[0]


def host_visible(ctx, key, values):
    """Whether the dialog shows the control for `key` given the current values."""
    return bool(ctx.call("SupportFinsEngine.optionVisibleJson", key, json.dumps(values)))


def host_report(stats):
    """The one-line result every plugin shows, from the engine's stats.

    Says what was placed, and -- quality first -- what wasn't: overhangs too shallow
    for a fin this way up, Full coverage's red its walls left bare, and pieces that
    start in mid-air. Same facts as the
    website's readout (web/ui/readout.js), shorter.
    """
    walls = stats.get("braces", 0) + stats.get("props", 0)   # tined + plain, as the site counts
    tines = stats.get("tines", 0)
    parts = [f"{walls} wall{'' if walls == 1 else 's'}, {tines} tine{'' if tines == 1 else 's'}"]
    check = stats.get("supportCheck")
    findings = stats.get("supportFindings") or 0
    if check == "incomplete":
        parts.append("support-section checks are incomplete; inspect all supports in the slicer")
    elif check == "unavailable":
        parts.append("support-section checks are unavailable for these settings")
    elif findings:
        first = float(stats.get("supportFirstZ") or 0)
        parts.append(f"{findings} support-section finding{'' if findings == 1 else 's'} need{'s' if findings == 1 else ''} slicer inspection (first at {first:.1f} mm)")
    braces = stats.get("swayBraces") or 0
    if braces:   # they hold the tall sides, not an overhang: never added to the walls
        parts[0] += f", {braces} sway brace{'' if braces == 1 else 's'}"
    holes = stats.get("smallHoleRegions") or 0
    if holes:
        parts.append(f"{holes} small-hole ceiling{'s' if holes != 1 else ''} left unsupported for bridging")
    bores = stats.get("counterbores") or 0
    if bores:   # the host took the steps off the part (Bridge counterbores): no fins there, flat
        parts.append(f"{bores} counterbore{'' if bores == 1 else 's'} bridged in steps")
    modelled = stats.get("counterboresModelled") or 0
    if modelled:   # a recess the plain shapes can't step: as modelled, with fins
        parts.append(f"{modelled} counterbore{'' if modelled == 1 else 's'} left as modelled (the recess isn't convex)")
    seating_skipped = stats.get("seatingSkipped", 0)
    if seating_skipped:
        parts.append(f"Landing unchanged on {seating_skipped} wall{'' if seating_skipped == 1 else 's'}; no verified correction, inspect support starts in the slicer")
    skipped_anchors = stats.get("anchorsSkipped", 0)
    if skipped_anchors:
        parts.append(f"Line anchors skipped on {skipped_anchors} wall{'' if skipped_anchors == 1 else 's'}; ordinary gap-only walls retained")
    unserved = stats.get("unserved") or 0
    if unserved:
        parts.append(f"{unserved} overhang{' is' if unserved == 1 else 's are'} too shallow "
                     "for a fin this way up (tilt the part steeper)")
    # Full coverage's red its walls didn't reach (the site's readout says the same)
    full_bare = stats.get("fullBare") or 0
    if stats.get("fullCapped"):
        parts.append(f"Full coverage stopped at its wall limit with {full_bare} mm² of overhang still bare (rotate the part)")
    elif full_bare:
        parts.append(f"{full_bare} mm² of overhang no wall can reach this way up (tilt the part)")
    floating = stats.get("floating") or 0
    if floating:
        drop = float(stats.get("floatingDrop") or 0)
        parts.append((f"one piece isn't joined to the rest: it starts {drop:.1f} mm up"
                      if floating == 1 else
                      f"{floating} pieces aren't joined to the rest: the first starts {drop:.1f} mm up")
                     + ", held only by supports")
    return "; ".join(parts)
