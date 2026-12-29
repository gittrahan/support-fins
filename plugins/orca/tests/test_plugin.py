"""Offline tests for the Orca plugin's Python side.

    python3 plugins/orca/build.py && python3 -m pytest -q plugins/orca/tests/

Runs the BUILT single-file plugin (engine bundle inlined) against fake_orca, a
stand-in for Orca's embedded module that slices parts with trimesh. What only a
real OrcaSlicer build can confirm is listed in plugins/orca/README.md.
"""
import importlib.util
import json
import pathlib
import sys

import numpy as np
import pytest
import trimesh
from shapely.geometry import Polygon as SPoly
from shapely.ops import unary_union

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import fake_orca  # noqa: E402

ORCA = fake_orca.install()
BUILT = HERE.parent / "build" / "support_fins_orca.py"
MODELS = HERE.parents[2] / "prototype" / "stress" / "models"


def load_plugin():
    if not BUILT.exists():
        pytest.skip("run plugins/orca/build.py first")
    spec = importlib.util.spec_from_file_location("support_fins_orca", BUILT)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


SF = load_plugin()


@pytest.fixture(autouse=True)
def _fresh_fin_cache():
    """Tests that stub the engine must not meet another test's cached fins, nor a part
    another test left skipped (its message waits for the next finished slice)."""
    SF._FIN_CACHE.clear()
    SF._NO_FINS = SF.NoFins()
    SF._OFF_PLATE = SF.OffPlate()
    yield
    SF._FIN_CACHE.clear()


@pytest.fixture
def region_walls(monkeypatch):
    """Auto's region-by-region walls (traced: false), for the tests of what the plugin
    does with a part Auto leaves bare or partly held: Auto's traced fins leave no stress
    part bare lying flat, so the tilt hint would never run."""
    real = SF.engine_options
    monkeypatch.setattr(SF, "engine_options", lambda *a, **k: {**real(*a, **k), "traced": False})


def rot_x(deg, shift=(0, 0, 0), scale=1.0):
    m = trimesh.transformations.rotation_matrix(np.radians(deg), [1, 0, 0])
    m[:3, :3] *= scale
    m[:3, 3] = shift
    return m


# ------------------------------------------------------------------ frame
def test_slice_frame_round_trip_and_refusal():
    f = SF.SliceFrame(np.array([100.0, 50.0]), np.array([140.0, 70.0]),
                      (-20_000_000, -10_000_000, 20_000_000, 10_000_000), 1e-6)
    pts = f.to_scaled(np.array([[100.0, 50.0], [140.0, 70.0], [120.0, 60.0]]))
    assert pts.tolist() == [[-20_000_000, -10_000_000], [20_000_000, 10_000_000], [0, 0]]
    with pytest.raises(ValueError):  # bbox 3x too big: not the footprint we think
        SF.SliceFrame(np.array([0.0, 0.0]), np.array([40.0, 20.0]),
                      (-60_000_000, -30_000_000, 60_000_000, 30_000_000), 1e-6)


# ------------------------------------------------------------------ end to end
def expected_islands(po, fins_posed):
    """Independent answer: trimesh-slice the part and every fin shell, shapely-union."""
    out = []
    shells = SF.split_shells(fins_posed)
    for L in po.layers():
        z = L.slice_z
        polys = []
        for mesh in [po.posed] + [trimesh.Trimesh(*_weld(sh)) for sh in shells]:
            sec = mesh.section(plane_origin=[0, 0, z + SF.PLANE_NUDGE], plane_normal=[0, 0, 1])
            if sec is None:
                continue
            planar, to3d = sec.to_2D()
            for p in planar.polygons_full:
                ext = po._to_xy(np.asarray(p.exterior.coords), to3d)
                holes = [po._to_xy(np.asarray(r.coords), to3d) for r in p.interiors]
                polys.append(SPoly(ext * fake_orca.SCALE, [h * fake_orca.SCALE for h in holes]).buffer(0))
        out.append(unary_union(polys) if polys else SPoly())
    return out


def _weld(tris):
    V, inv = np.unique(np.round(tris.reshape(-1, 3), 6), axis=0, return_inverse=True)
    return V, inv.reshape(-1, 3)


def run_case(model, trafo, layer_height=0.2, config=None):
    part = trimesh.load(MODELS / f"{model}.stl")
    po = fake_orca.FakePrintObject(part, trafo, layer_height=layer_height)
    # the fins the plugin will compute, in the same centred frame as po.posed
    soup = SF.posed_part_soup(po)
    soup = soup - np.array([po.center_mm[0], po.center_mm[1], soup[:, :, 2].min()])
    fins, stats = SF.compute_fins(soup, layer_height, {**SF._DEFAULTS, **(config or {})})
    want = expected_islands(po, fins)
    cap = SF.SupportFinsSlicing()
    cap._config = json.dumps(config or {})
    res = cap.execute(fake_orca.Ctx(po))
    return po, res, want, stats


@pytest.mark.parametrize("model,deg,shift,scale,config", [
    ("cube", 45, (137.25, 88.5, 12.0), 1.0, None),     # parked off-centre, lifted
    ("wedge", 45, (40.0, 200.0, 0.0), 1.0, None),
    ("ramp", 45, (-30.0, 5.0, 0.0), 1.004, None),      # with XY/Z shrinkage compensation
    # Full coverage: its mixed squat/full walls once met face on face, and the oracle
    # (trimesh reads topology) lost their section on the low layers (local issue 057)
    ("lbracket", 40, (20.0, -15.0, 0.0), 1.0, {"mode": "full"}),
])
def test_fins_land_exactly_where_a_finned_stl_would(model, deg, shift, scale, config):
    po, res, want, stats = run_case(model, rot_x(deg, shift, scale), config=config)
    assert res.status is fake_orca.PluginResult.Success, res
    assert stats["braces"] >= 1
    worst, total_fin = 0.0, 0.0
    for L, w in zip(po.layers(), want):
        got = L.islands()
        diff = got.symmetric_difference(w).area / fake_orca.SCALE ** 2   # mm^2
        worst = max(worst, diff)
    # tolerance: slicer vertex rounding (1 nm) and chord differences, per layer
    assert worst < 0.05, f"{res.message}: worst per-layer mismatch {worst:.4f} mm^2"
    assert " walls, " in res.message or " wall, " in res.message


def test_no_fins_still_reports_overhangs_left_bare(monkeypatch):
    # The torus case: nothing placed, but 2 overhangs too shallow -- never "no fins needed".
    part = trimesh.load(MODELS / "cube.stl")
    po = fake_orca.FakePrintObject(part, rot_x(45, (50, 50, 0)))
    monkeypatch.setattr(SF, "compute_fins_steps", lambda *a: (np.zeros((0, 3, 3)), {"unserved": 2}, []))
    assert "2 overhangs are too shallow" in SF.inject_fins(po, dict(SF._DEFAULTS), 0.2, 1e-6)
    SF._FIN_CACHE.clear()   # a stub's answer is not the next stub's
    monkeypatch.setattr(SF, "compute_fins_steps", lambda *a: (np.zeros((0, 3, 3)), {"smallHoleRegions": 1}, []))
    assert "1 small-hole ceiling left unsupported for bridging" in SF.inject_fins(po, dict(SF._DEFAULTS), 0.2, 1e-6)
    SF._FIN_CACHE.clear()
    monkeypatch.setattr(SF, "compute_fins_steps", lambda *a: (np.zeros((0, 3, 3)), {}, []))
    assert SF.inject_fins(po, dict(SF._DEFAULTS), 0.2, 1e-6) == "no fins needed"


def test_fins_that_reach_no_layer_are_not_reported_as_added(monkeypatch):
    part = trimesh.load(MODELS / "cube.stl")
    po = fake_orca.FakePrintObject(part, rot_x(45, (50, 50, 0)))
    far = np.array([[[0, 0, 900.0], [1, 0, 900.0], [0, 1, 901.0]]])   # above every layer
    monkeypatch.setattr(SF, "compute_fins_steps", lambda *a: (far, {"braces": 1, "tines": 2}, []))
    assert "nothing was added" in SF.inject_fins(po, dict(SF._DEFAULTS), 0.2, 1e-6)


def test_fins_actually_add_material_under_the_overhang():
    po, res, want, _ = run_case("cube", rot_x(45, (50, 50, 0)))
    part_only = fake_orca.FakePrintObject(trimesh.load(MODELS / "cube.stl"), rot_x(45, (50, 50, 0)))
    added = sum(L.islands().area - P.islands().area for L, P in zip(po.layers(), part_only.layers()))
    assert added > 0, "no fin material was added"


def test_first_layer_fins_get_elephant_foot_compensation_like_orca():
    part = trimesh.load(MODELS / "cube.stl")
    tr = rot_x(45, (60, 60, 0))
    plain = fake_orca.FakePrintObject(part, tr)
    efc = fake_orca.FakePrintObject(part, tr, config={"elefant_foot_compensation": "0.1",
                                                      "elefant_foot_compensation_layers": "1"})
    raft = fake_orca.FakePrintObject(part, tr, config={"elefant_foot_compensation": "0.1", "raft_layers": "2"})
    for po in (plain, efc, raft):
        SF.SupportFinsSlicing().execute(fake_orca.Ctx(po))
    a0, e0, r0 = (po.layers()[0].islands().area for po in (plain, efc, raft))
    assert e0 < a0, "layer 0 fins were not compensated"
    assert r0 == a0, "compensation must be off on a raft, like Orca"
    assert efc.layers()[1].islands().area == plain.layers()[1].islands().area, "only the first layer shrinks"


def test_part_with_orca_supports_on_is_left_alone():
    part = trimesh.load(MODELS / "cube.stl")
    po = fake_orca.FakePrintObject(part, rot_x(45), config={"enable_support": "1"})
    before = [L.islands().area for L in po.layers()]
    res = SF.SupportFinsSlicing().execute(fake_orca.Ctx(po))
    assert "skipped" in res.message
    assert [L.islands().area for L in po.layers()] == before


def test_other_steps_and_disabled_config_do_nothing():
    part = trimesh.load(MODELS / "cube.stl")
    po = fake_orca.FakePrintObject(part, rot_x(45))
    before = [L.islands().area for L in po.layers()]
    cap = SF.SupportFinsSlicing()
    cap.execute(fake_orca.Ctx(po, step=fake_orca.Step.posPerimeters))
    cap._config = json.dumps({"enabled": False})
    assert "disabled" in cap.execute(fake_orca.Ctx(po)).message
    assert [L.islands().area for L in po.layers()] == before


def test_errors_are_reported_not_raised(monkeypatch):
    part = trimesh.load(MODELS / "cube.stl")
    po = fake_orca.FakePrintObject(part, rot_x(45))
    monkeypatch.setattr(SF, "compute_fins_steps", lambda *a: (_ for _ in ()).throw(RuntimeError("boom")))
    res = SF.SupportFinsSlicing().execute(fake_orca.Ctx(po))
    assert res.status is fake_orca.PluginResult.RecoverableError and "boom" in res.message


def test_plugin_registers_its_capabilities():
    ORCA.registered.clear()
    SF.SupportFinsPlugin().register_capabilities()
    assert ORCA.registered == [SF.SupportFinsSlicing, SF.TurnOnSupportFins, SF.TurnOffSupportFins]


def test_mirrored_part_gets_the_same_fins_as_its_twin():
    """Orca's mirror tool leaves a matrix with det < 0, which flips every triangle's
    winding. The engine finds overhangs from face normals, so the plugin must put the
    winding back: a mirrored part gets the same fins as the same shape modelled
    mirrored. (Before the fix: lbracket at 35 deg dropped from 4 fins to 1.)"""
    part = trimesh.load(MODELS / "lbracket.stl")
    mirror = np.diag([-1.0, 1.0, 1.0, 1.0])
    po = fake_orca.FakePrintObject(part, rot_x(35) @ mirror)
    soup = SF.posed_part_soup(po)
    signed = np.einsum("ij,ij->i", soup[:, 0], np.cross(soup[:, 1], soup[:, 2])).sum() / 6
    assert signed > 0, "mirrored part came through inside-out"
    twin = part.copy()
    twin.apply_transform(mirror)                      # trimesh repairs the winding itself
    ref = fake_orca.FakePrintObject(twin, rot_x(35))
    _, s_mir = SF.compute_fins(soup, 0.2, dict(SF._DEFAULTS))
    _, s_ref = SF.compute_fins(SF.posed_part_soup(ref), 0.2, dict(SF._DEFAULTS))
    assert s_ref["braces"] >= 1
    assert (s_mir["braces"], s_mir["tines"]) == (s_ref["braces"], s_ref["tines"])


# ------------------------------------------------------------------ config
def _fin_area(config, model="lbracket", deg=40):
    po = fake_orca.FakePrintObject(trimesh.load(MODELS / f"{model}.stl"), rot_x(deg))
    before = sum(L.islands().area for L in po.layers())
    cap = SF.SupportFinsSlicing()
    cap._config = json.dumps(config)
    res = cap.execute(fake_orca.Ctx(po))
    return sum(L.islands().area for L in po.layers()) - before, res


def test_every_engine_setting_is_a_config_key():
    # every options.json setting but Orca's own layer height is taken, as Orca stores
    # the config (a JSON string); written out at its default it builds what leaving it
    # out builds
    ctx = SF._engine_ctx()
    every = {o["key"]: o["default"] for o in SF.host_schema(ctx)["options"]
             if o.get("hostSupplied") != "slicer"}
    assert {"mode", "gap", "threshold", "padStyle", "cutout", "sway.on"} <= set(every)
    assert _fin_area(json.loads(json.dumps(every)))[0] == _fin_area({})[0] > 0


def test_the_default_config_is_the_plugins_own_keys_only():
    # Orca's Restore defaults writes this back as the stored config: every setting in
    # it would pin those users to today's defaults when the site's change
    assert SF.SupportFinsSlicing().get_default_config() == {"enabled": True, "apply_to": "no-supports"}


def test_hand_written_values_read_as_before():
    ctx = SF._engine_ctx()
    want = SF.engine_options(ctx, {"coverage": 0.5, "tines": False}, 0.2)
    for cfg in ({"coverage": "0.5", "tines": "false"}, {"coverage": 0.5, "tines": 0}, {"coverage": 0.5, "tines": "0"}):
        assert SF.engine_options(ctx, cfg, 0.2) == want, cfg
    assert SF.engine_options(ctx, {"tines": 1}, 0.2)["tines"] is True
    # a config that says it's off is off, string or not
    po = fake_orca.FakePrintObject(trimesh.load(MODELS / "cube.stl"), rot_x(45))
    cap = SF.SupportFinsSlicing()
    cap._config = json.dumps({"enabled": "false"})
    assert "disabled" in cap.execute(fake_orca.Ctx(po)).message


def test_an_old_saved_config_builds_the_fins_it_always_did():
    # main's compute_fins sent exactly these options for the old default config
    old = {"enabled": True, "apply_to": "no-supports", "coverage": 0.5, "tines": True,
           "tine_density": 0.0, "bed_pad": True}
    po = fake_orca.FakePrintObject(trimesh.load(MODELS / "lbracket.stl"), rot_x(40))
    soup = SF.posed_part_soup(po)
    then = SF.host_compute(SF._engine_ctx(), soup, {"mode": "auto", "bedPad": True, "tines": True,
                                                    "tineDensity": 0.0, "coverage": 0.5, "layerHeight": 0.2})[0]
    now = SF.compute_fins(soup, 0.2, old)[0]
    assert then.shape == now.shape and np.array_equal(then, now)


def test_older_config_names_still_work():
    ctx = SF._engine_ctx()
    old = {"enabled": True, "apply_to": "all", "coverage": 0.25, "tines": True,
           "tine_density": 0.4, "bed_pad": False}
    assert SF.engine_options(ctx, old, 0.16) == SF.engine_options(
        ctx, {"coverage": 0.25, "tines": True, "tineDensity": 0.4, "padStyle": "off"}, 0.16)
    # bed_pad true leaves the pad style alone
    assert SF.engine_options(ctx, {"bed_pad": True, "padStyle": "sure"}, 0.2)["padStyle"] == "sure"


def test_full_coverage_from_the_config_adds_walls(region_walls):
    # the staircase at X40: Auto leaves its treads' edges red (the lbracket's are held
    # by Auto's flush end walls since #269, so Full had nothing left to add there)
    auto, _ = _fin_area({}, model="staircase")
    full, res = _fin_area({"mode": "full"}, model="staircase")
    assert full > auto * 1.2, f"Full {full:.0f} vs Auto {auto:.0f} mm2 of fin cross-section"
    assert "walls" in res.message


def test_a_bad_key_or_value_fails_the_slice_by_name():
    for config, want in (({"sparkle": 1}, "sparkle"), ({"mode": "draw"}, "mode"),
                         ({"gap": 3}, "gap"), ({"layerHeight": 0.1}, "Orca's own layer height"),
                         ({"nozzle": "0.8"}, "Orca's own nozzle")):
        _, res = _fin_area(config)
        assert res.status is fake_orca.PluginResult.RecoverableError and want in res.message, res.message
        assert "ValueError" not in res.message, res.message


class _Cfg:
    def __init__(self, **kv):
        self.kv = kv

    def config_value(self, key):
        return self.kv.get(key)


@pytest.mark.parametrize("cfg,want", [
    ({}, None),                                                   # Orca doesn't say: engine's 0.4
    ({"nozzle_diameter": "0.6"}, 0.6),
    ({"nozzle_diameter": "0.4,0.8", "wall_filament": "2"}, 0.8),  # the wall extruder's
    ({"nozzle_diameter": [0.4, 0.8], "wall_filament": "9"}, 0.8), # past the list: the last
    ({"nozzle_diameter": "junk"}, None),
])
def test_nozzle_comes_from_orcas_printer_settings(cfg, want):
    assert SF._nozzle(_Cfg(**cfg)) == want


def test_the_nozzle_reaches_the_engine():
    po = fake_orca.FakePrintObject(trimesh.load(MODELS / "cube.stl"), rot_x(45))
    soup = SF.posed_part_soup(po)
    soup = soup - np.array([0.0, 0.0, soup[:, :, 2].min()])
    default, _ = SF.compute_fins(soup, 0.2, dict(SF._DEFAULTS))
    same, _ = SF.compute_fins(soup, 0.2, dict(SF._DEFAULTS), 0.4)
    wide, _ = SF.compute_fins(soup, 0.2, dict(SF._DEFAULTS), 0.8)
    assert np.array_equal(default, same)
    assert default.shape != wide.shape or not np.allclose(default, wide)


# ------------------------------------------------------------------ notifications (#477)
def _slice(cap, *pos):
    """One slicing job as Orca runs it: SliceStarted, each part's posSlice hook, then
    SlicingJobComplete (on the UI thread, where a notification is safe)."""
    ORCA.notifications.clear()
    cap.on_lifecycle_event(ORCA.LifecycleEvent.SliceStarted, fake_orca.LifecycleEventContext())
    for po in pos:
        cap.execute(fake_orca.Ctx(po))
    assert ORCA.notifications == [], "nothing may touch the UI from the slicing hook"


def _complete(cap, code=None):
    ORCA.notifications.clear()
    cap.on_lifecycle_event(ORCA.LifecycleEvent.SlicingJobComplete,
                           fake_orca.LifecycleEventContext(code or ORCA.LifecycleEvtCode.Ok))
    return list(ORCA.notifications)


def test_results_show_as_one_notification_when_slicing_completes():
    cube = fake_orca.FakePrintObject(trimesh.load(MODELS / "cube.stl"), rot_x(45), name="cube")
    bracket = fake_orca.FakePrintObject(trimesh.load(MODELS / "lbracket.stl"), rot_x(35), name="bracket")
    cap = SF.SupportFinsSlicing()
    _slice(cap, cube, bracket)
    shown = _complete(cap)
    assert len(shown) == 1
    level, text = shown[0]
    lines = text.split("\n")
    assert [ln.split(":")[0] for ln in lines] == ["Support Fins, cube", "Support Fins, bracket"]
    assert all("wall" in ln for ln in lines)
    assert level is ORCA.host.ui.NotificationLevel.ImportantNotificationLevel
    assert _complete(cap) == [], "shown once, not again on the next job"


def test_overhangs_left_bare_raise_a_warning(monkeypatch):
    po = fake_orca.FakePrintObject(trimesh.load(MODELS / "cube.stl"), rot_x(45), name="flat")
    monkeypatch.setattr(SF, "compute_fins_steps", lambda *a: (np.zeros((0, 3, 3)), {"unserved": 3}, []))
    cap = SF.SupportFinsSlicing()
    _slice(cap, po)
    [(level, text)] = _complete(cap)
    assert level is ORCA.host.ui.NotificationLevel.WarningNotificationLevel
    assert "3 overhangs are too shallow" in text and "tilt the part steeper" in text


def test_a_part_that_got_no_fins_is_a_serious_warning(monkeypatch):
    ok = fake_orca.FakePrintObject(trimesh.load(MODELS / "cube.stl"), rot_x(45), name="ok")
    cap = SF.SupportFinsSlicing()
    cap._config = json.dumps({"sparkle": 1})
    _slice(cap, ok)
    [(level, text)] = _complete(cap)
    assert level is ORCA.host.ui.NotificationLevel.SeriousWarningNotificationLevel
    assert text.startswith("Support Fins, ok: no fins added:") and "sparkle" in text


def test_a_cancelled_or_failed_slice_shows_nothing_and_leaves_nothing_behind():
    po = fake_orca.FakePrintObject(trimesh.load(MODELS / "cube.stl"), rot_x(45))
    cap = SF.SupportFinsSlicing()
    for code in (ORCA.LifecycleEvtCode.Warn, ORCA.LifecycleEvtCode.Error):
        _slice(cap, po)
        assert _complete(cap, code) == []
        assert _complete(cap) == [], "a stale result must not show on the next job"


def test_a_failed_slice_still_says_which_parts_got_no_fins():
    good = fake_orca.FakePrintObject(trimesh.load(MODELS / "cube.stl"), rot_x(45), name="good")
    cap, bad = SF.SupportFinsSlicing(), SF.SupportFinsSlicing()
    bad._config = json.dumps({"sparkle": 1})
    _slice(cap)
    cap.execute(fake_orca.Ctx(good))
    bad.execute(fake_orca.Ctx(fake_orca.FakePrintObject(trimesh.load(MODELS / "cube.stl"), rot_x(45), name="bad")))
    [(level, text)] = _complete(cap, ORCA.LifecycleEvtCode.Error)
    assert level is ORCA.host.ui.NotificationLevel.SeriousWarningNotificationLevel
    assert text.startswith("Support Fins, bad: no fins added") and "good" not in text


def test_a_new_slice_drops_what_a_cancelled_one_left():
    cap = SF.SupportFinsSlicing()
    _slice(cap, fake_orca.FakePrintObject(trimesh.load(MODELS / "cube.stl"), rot_x(45), name="old"))
    _slice(cap, fake_orca.FakePrintObject(trimesh.load(MODELS / "cube.stl"), rot_x(45), name="new"))
    [(_, text)] = _complete(cap)
    assert "old" not in text and text.startswith("Support Fins, new:")


def test_a_part_that_needs_no_fins_is_not_announced(monkeypatch):
    monkeypatch.setattr(SF, "compute_fins_steps", lambda *a: (np.zeros((0, 3, 3)), {}, []))
    cap = SF.SupportFinsSlicing()
    _slice(cap, fake_orca.FakePrintObject(trimesh.load(MODELS / "cube.stl"), rot_x(45)))
    assert _complete(cap) == []


@pytest.mark.parametrize("stats,touched,want", [
    ({}, 5, False),
    ({"smallHoleRegions": 2}, 5, False),        # left for bridging by design
    ({"unserved": 1}, 5, True),
    ({"floating": 1}, 5, True),
    ({"supportFindings": 2}, 5, True),
    ({"supportCheck": "incomplete"}, 5, True),
    ({"supportCheck": "unavailable"}, 5, True),
    ({"supportCheck": "ok"}, 5, False),
    ({"fullBare": 29}, 5, True),                # Full coverage's red no wall reached (#497)
    ({"fullBare": 573, "fullCapped": True}, 5, True),
    ({"fullBare": 0, "fullCapped": False}, 5, False),
    ({}, 0, True),                              # placed, but no layer took them
])
def test_what_needs_a_look(stats, touched, want):
    assert SF._attention(stats, touched) is want


def test_many_parts_are_counted_past_the_line_limit():
    notes = [(f"p{i}", "1 wall, 2 tines", "info") for i in range(SF._NOTE_LINES + 3)]
    text = SF.notification_text(notes)
    assert text.count("\n") == SF._NOTE_LINES
    assert text.endswith("and 3 more parts (see support_fins_log.jsonl)")


def test_other_events_and_an_orca_without_lifecycle_events_are_ignored(monkeypatch):
    cap = SF.SupportFinsSlicing()
    ORCA.notifications.clear()
    cap.on_lifecycle_event(ORCA.LifecycleEvent.ObjectAdded, fake_orca.LifecycleEventContext())
    SF._note(fake_orca.FakePrintObject(trimesh.load(MODELS / "cube.stl"), rot_x(45)), "1 wall, 2 tines", "info")
    monkeypatch.delattr(ORCA, "LifecycleEvent")
    cap.on_lifecycle_event("SlicingJobComplete", fake_orca.LifecycleEventContext())
    assert ORCA.notifications == []
    assert SF._take_notes(), "an Orca without lifecycle events leaves the notes alone"


def test_the_notification_step_is_logged_and_a_failure_says_why(monkeypatch):
    lines = []
    monkeypatch.setattr(SF, "_write_log", lines.append)
    cap = SF.SupportFinsSlicing()
    SF._take_notes()
    SF._note(fake_orca.FakePrintObject(trimesh.load(MODELS / "cube.stl"), rot_x(45)), "1 wall, 2 tines", "info")
    assert _complete(cap) and lines[-1]["lifecycle"] == "SlicingJobComplete" and lines[-1]["shown"] == 1
    SF._note(fake_orca.FakePrintObject(trimesh.load(MODELS / "cube.stl"), rot_x(45)), "1 wall, 2 tines", "info")
    monkeypatch.setattr(ORCA.host.ui, "push_notification", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("no ui")))
    assert _complete(cap) == []
    assert lines[-1]["error"] == "RuntimeError: no ui" and lines[-1]["notes"] == 1


# ------------------------------------------------------------------ settings page (#477)
def test_orca_shows_the_settings_page_instead_of_the_json_editor():
    cap = SF.SupportFinsSlicing()
    assert cap.has_config_ui() is True
    page = cap.get_config_ui()
    assert "__SF_DATA__" not in page and "__SF_CONFIG_JS__" not in page
    data = json.loads(page.split("window.SF_DATA = ", 1)[1].split(";</script>", 1)[0])
    assert data["defaults"] == SF._DEFAULTS
    assert [o["key"] for o in data["schema"]["options"]] == [o["key"] for o in SF.host_schema(SF._engine_ctx(), SF.HOST)["options"]]
    assert "var SF = (function" in page and "saveConfig" in page


def test_no_text_in_the_settings_data_can_close_its_script_tag(monkeypatch):
    schema = {"sections": [], "options": [{"key": "x", "label": "</script><b>"}]}
    page = SF.config_page_html(schema)
    data = page.split("window.SF_DATA = ", 1)[1].split(";</script>", 1)[0]
    assert "</script" not in data and json.loads(data)["schema"]["options"][0]["label"] == "</script><b>"


def test_a_settings_page_that_cannot_be_built_falls_back_to_orcas_json_editor(monkeypatch):
    monkeypatch.setattr(SF, "host_schema", lambda *a: (_ for _ in ()).throw(RuntimeError("no engine")))
    assert SF.SupportFinsSlicing().get_config_ui() == ""


# ------------------------------------------------------------------ tilt hint (#477)
def test_bare_overhangs_come_with_a_tilt_to_try(region_walls):
    po = fake_orca.FakePrintObject(trimesh.load(MODELS / "torus.stl"), np.eye(4), name="torus")
    log = {}
    msg = SF.inject_fins(po, dict(SF._DEFAULTS), 0.2, 1e-6, log)
    assert "too shallow for a fin this way up" in msg
    assert "; laying it on its " in msg and "(Lay on face, F)" in msg, msg
    bare = int(msg.split(" overhang")[0].split("; ")[-1])   # "...; 2 overhangs are too shallow..."
    assert log["tilt"]["unserved"] < bare and log["tilt_seconds"] >= 0


def test_no_tilt_is_tried_when_nothing_is_bare(monkeypatch):
    calls = []
    monkeypatch.setattr(SF, "host_tilt", lambda *a: calls.append(a))
    po = fake_orca.FakePrintObject(trimesh.load(MODELS / "cube.stl"), rot_x(45))
    SF.inject_fins(po, dict(SF._DEFAULTS), 0.2, 1e-6, {})
    assert calls == []


def test_a_tilt_that_fails_never_costs_the_fins(monkeypatch, region_walls):
    monkeypatch.setattr(SF, "host_tilt", lambda *a: (_ for _ in ()).throw(RuntimeError("boom")))
    po = fake_orca.FakePrintObject(trimesh.load(MODELS / "torus.stl"), np.eye(4))
    log = {}
    msg = SF.inject_fins(po, dict(SF._DEFAULTS), 0.2, 1e-6, log)
    assert "too shallow" in msg and "Lay on face" not in msg and log["tilt_error"] == "RuntimeError: boom"
    assert msg.endswith("(tilt the part steeper)"), msg


# ------------------------------------------------------------------ macOS JIT
def test_jit_follows_the_orca_build(monkeypatch):
    """V8 runs with JIT where Orca's app allows it: builds with orca.host.app_info (2.5.0+)."""
    seen = []
    monkeypatch.setattr(SF, "host_engine", lambda js, jit=None: seen.append(jit))
    monkeypatch.setattr(SF, "_JIT_OK", hasattr(ORCA.host, "app_info"))
    SF._engine_ctx()
    assert seen == [False], "the fake orca has no app_info: an older Orca, jitless on macOS"
    monkeypatch.setattr(ORCA.host, "app_info", lambda: {}, raising=False)
    fresh = load_plugin()
    monkeypatch.setattr(fresh, "host_engine", lambda js, jit=None: seen.append(jit))
    fresh._engine_ctx()
    assert seen[-1] is True


# ------------------------------------------------------------------ fin cache
def _run(model="cube", trafo=None, cfg=None, lh=0.2, nozzle=None, log=None):
    po = fake_orca.FakePrintObject(trimesh.load(MODELS / f"{model}.stl"),
                                   rot_x(45) if trafo is None else trafo, layer_height=lh)
    log = {} if log is None else log
    msg = SF.inject_fins(po, {**SF._DEFAULTS, **(cfg or {})}, lh, 1e-6, log, nozzle=nozzle)
    return po, msg, log


def _islands(po):
    return [L.islands().wkb for L in po.layers()]


def _same_layers(a, b):
    """Every layer's islands identical to the last coordinate."""
    return _islands(a) == _islands(b)


def test_a_cache_hit_gives_the_same_layers_and_message_as_the_miss():
    po1, msg1, log1 = _run()
    po2, msg2, log2 = _run()
    assert (log1["fin_cache"], log2["fin_cache"]) == ("miss", "hit")
    assert msg1 == msg2 and " walls, " in msg1 or " wall, " in msg1
    assert _same_layers(po1, po2) and any(L.islands().area for L in po1.layers())
    assert log1["layers"] == log2["layers"] and log1["engine"] == log2["engine"]


def test_moving_the_part_on_the_plate_hits_the_cache():
    po1, msg1, _ = _run(trafo=rot_x(45, (10, 20, 0)))
    for shift in [(137.25, -88.5, 0), (0.3, 0.1, 12.0), (-400.0, 250.0, 3.3)]:
        po2, msg2, log2 = _run(trafo=rot_x(45, shift))
        assert log2["fin_cache"] == "hit", shift
        assert msg2 == msg1
        # the fake slicer centres the footprint, so the layers are the same as the first run's
        assert _same_layers(po1, po2)


def test_a_moved_part_matches_a_fresh_build_at_the_new_spot():
    _run(trafo=rot_x(45, (0, 0, 0)))
    po_hit, _, log = _run(trafo=rot_x(45, (91.0, -33.0, 5.0)))
    assert log["fin_cache"] == "hit"
    SF._FIN_CACHE.clear()
    po_miss, _, log = _run(trafo=rot_x(45, (91.0, -33.0, 5.0)))
    assert log["fin_cache"] == "miss" and _same_layers(po_hit, po_miss)


def test_turning_the_part_about_z_misses():
    _run(trafo=rot_x(45))
    rz = trimesh.transformations.rotation_matrix(np.radians(30), [0, 0, 1])
    assert _run(trafo=rz @ rot_x(45))[2]["fin_cache"] == "miss"
    assert _run(trafo=rot_x(45))[2]["fin_cache"] == "hit"   # the first pose is still held


@pytest.mark.parametrize("cfg", [{"gap": 0.3}, {"mode": "full"}, {"tineDensity": 0.5}, {"padStyle": "off"}])
def test_any_fin_option_change_misses(cfg):
    _run()
    assert _run(cfg=cfg)[2]["fin_cache"] == "miss"
    assert _run(cfg=cfg)[2]["fin_cache"] == "hit"


def test_layer_height_or_nozzle_change_misses():
    _run()
    assert _run(lh=0.16)[2]["fin_cache"] == "miss"
    assert _run(nozzle=0.6)[2]["fin_cache"] == "miss"
    assert _run(nozzle=0.6)[2]["fin_cache"] == "hit"
    assert _run()[2]["fin_cache"] == "hit"


def test_a_different_part_misses():
    _run("cube")
    assert _run("wedge")[2]["fin_cache"] == "miss"


def test_the_elephant_foot_is_applied_after_the_cache(monkeypatch):
    # Orca setting changes that re-run posSlice (elephant foot, xy compensation) are not fin
    # inputs: the fins hit, and the first layers are still shrunk by the new value.
    po1, _, _ = _run()
    po2 = fake_orca.FakePrintObject(trimesh.load(MODELS / "cube.stl"), rot_x(45),
                                    config={"elefant_foot_compensation": "0.2",
                                            "elefant_foot_compensation_layers": "2"})
    log = {}
    SF.inject_fins(po2, dict(SF._DEFAULTS), 0.2, 1e-6, log)
    assert log["fin_cache"] == "hit"
    assert po2.layers()[0].islands().area < po1.layers()[0].islands().area   # shrunk after the cache


def test_a_failed_tilt_hint_is_not_cached(monkeypatch, region_walls):
    monkeypatch.setattr(SF, "host_tilt", lambda *a: (_ for _ in ()).throw(RuntimeError("boom")))
    assert _run("torus", np.eye(4))[2]["fin_cache"] == "miss (not kept)"
    monkeypatch.undo()
    assert _run("torus", np.eye(4))[2]["fin_cache"] == "miss"


def test_the_cache_is_bounded_and_evicts_the_least_recently_used():
    c = SF.FinCache(entries=2, max_triangles=100)
    mk = lambda n: {"fins": np.zeros((n, 3, 3)), "stats": {}, "report": "", "extra": {}}
    c.put("a", mk(10)); c.put("b", mk(10))
    assert c.get("a") is not None          # a is now the most recent
    c.put("c", mk(10))
    assert c.get("b") is None and c.get("a") is not None and c.get("c") is not None
    assert not c.put("huge", mk(101)) and c.get("huge") is None   # too big to keep
    c.put("d", mk(60)); c.put("e", mk(60))   # 120 > 100 triangles: the oldest goes
    assert len(c) == 1 and c.get("e") is not None


def test_the_cache_is_safe_across_threads():
    import threading
    c = SF.FinCache(entries=4)
    def work(i):
        for j in range(200):
            k = f"k{(i + j) % 9}"
            if c.get(k) is None:
                c.put(k, {"fins": np.zeros((1, 3, 3)), "stats": {}, "report": "", "extra": {}})
    ts = [threading.Thread(target=work, args=(i,)) for i in range(6)]
    [t.start() for t in ts]; [t.join() for t in ts]
    assert len(c) <= 4


def test_a_cached_tilt_hint_comes_back_with_the_report(region_walls):
    po1, msg1, log1 = _run("torus", np.eye(4))
    po2, msg2, log2 = _run("torus", np.eye(4))
    assert log2["fin_cache"] == "hit" and msg1 == msg2 and "Lay on face" in msg2
    assert log1["tilt"] == log2["tilt"]


def test_a_bad_config_still_fails_even_when_the_part_is_cached():
    _run()
    with pytest.raises(ValueError):
        _run(cfg={"sparkle": 1})


def test_a_hit_is_much_faster_than_a_miss():
    _, _, miss = _run("staircase")
    _, _, hit = _run("staircase")
    assert (miss["fin_cache"], hit["fin_cache"]) == ("miss", "hit")
    assert hit["fin_build_seconds"] * 20 < miss["fin_build_seconds"], (miss["fin_build_seconds"], hit["fin_build_seconds"])


# ------------------------------------------------------------------ Orca's own layers (levels)
def _po(model="cube", trafo=None, lh=0.2, **layers):
    return fake_orca.FakePrintObject(trimesh.load(MODELS / f"{model}.stl"),
                                     rot_x(45) if trafo is None else trafo, layer_height=lh, **layers)


def _seated_soup(po):
    soup = SF.posed_part_soup(po)
    return soup - np.array([po.center_mm[0], po.center_mm[1], soup[:, :, 2].min()])


VARIABLE = [0.2, 0.12, 0.08, 0.16, 0.24, 0.28, 0.2]   # a variable layer height profile, repeated


def test_orcas_layers_become_the_engines_levels():
    # uniform layers are the engine's own grid: nothing is sent, as before
    assert SF.layer_levels(_po(), 0.2) is None
    assert SF.layer_levels(_po(lh=0.12), 0.12) is None
    # a 0.3 mm first layer under 0.2 mm layers
    po = _po(first_layer_height=0.3)
    lv = SF.layer_levels(po, 0.2)
    assert lv[:4] == [0.0, 0.3, 0.5, 0.7] and len(lv) == len(po.layers()) + 1
    assert lv[-1] == round(po.layers()[-1].print_z, 6)
    # a variable layer height profile, every boundary where Orca slices
    po = _po(layer_heights=VARIABLE)
    lv = SF.layer_levels(po, 0.2)
    assert lv == [0.0] + [round(L.print_z, 6) for L in po.layers()]
    assert {round(b - a, 6) for a, b in zip(lv, lv[1:])} == set(VARIABLE)
    # a raft lifts print_z, not the object's layers: the same boundaries from 0
    assert SF.layer_levels(_po(first_layer_height=0.3, print_z_min=0.62), 0.2) == SF.layer_levels(_po(first_layer_height=0.3), 0.2)
    assert SF.layer_levels(_po(print_z_min=0.62), 0.2) is None


def test_layers_that_do_not_read_as_a_stack_leave_the_grid():
    from types import SimpleNamespace as L
    class PO:
        def __init__(self, layers):
            self._l = layers
        def layers(self):
            return self._l
    assert SF.layer_levels(PO([]), 0.2) is None
    assert SF.layer_levels(PO([L(print_z=0.3, height=0.3), L(print_z=0.3, height=0.2)]), 0.2) is None   # no rise
    assert SF.layer_levels(PO([L(print_z=0.3, height=0.3), L(slice_z=0.4)]), 0.2) is None              # no print_z
    assert SF.layer_levels(PO([L(print_z="x", height=0.3)]), 0.2) is None
    log = {}
    SF.inject_fins(_po(), dict(SF._DEFAULTS), 0.2, 1e-6, log)
    assert log["levels"] == "grid"
    class NoPrintZ:   # a binding with no print_z: the grid, and the log says so
        def __init__(self, layer):
            self._layer = layer
        def __getattr__(self, name):
            if name == "print_z":
                raise AttributeError(name)
            return getattr(self._layer, name)
    po = _po()
    real = [NoPrintZ(layer) for layer in po.layers()]
    po.layers = lambda: real
    log = {}
    SF.inject_fins(po, dict(SF._DEFAULTS), 0.2, 1e-6, log)
    assert log["levels"] == "unread"


def test_orcas_layers_reach_the_engine(monkeypatch):
    seen = []
    real = SF.host_compute_steps
    monkeypatch.setattr(SF, "host_compute_steps", lambda ctx, soup, options: (seen.append(options), real(ctx, soup, options))[1])
    for po in (_po(), _po(first_layer_height=0.3), _po(layer_heights=VARIABLE)):
        log = {}
        SF.inject_fins(po, dict(SF._DEFAULTS), 0.2, 1e-6, log)
        want = SF.layer_levels(po, 0.2)
        if want is None:   # uniform: the options are what they always were
            assert "levels" not in seen[-1] and log["levels"] == "grid"
        else:
            assert seen[-1]["levels"] == want, log["levels"]
            assert log["levels"] == SF._levels_note(want)
    assert log["levels"]["thinnest"] == 0.08 and log["levels"]["thickest"] == 0.28


def test_the_config_cannot_set_the_layers():
    with pytest.raises(ValueError, match="levels"):
        SF.engine_options(SF._engine_ctx(), {**SF._DEFAULTS, "levels": [0, 0.3]}, 0.2)


@pytest.mark.parametrize("model,deg,layers", [
    ("cube", 45, {"first_layer_height": 0.3}),
    ("lbracket", 40, {"first_layer_height": 0.28}),
    ("ramp", 45, {"layer_heights": VARIABLE}),
])
def test_fins_on_orcas_layers_land_where_a_finned_stl_would(model, deg, layers):
    # the oracle: the engine run on the posed part with the same boundaries, sliced by
    # trimesh at Orca's own layers
    po = _po(model, rot_x(deg, (31.0, -12.0, 0.0)), **layers)
    soup = _seated_soup(po)
    lv = SF.layer_levels(po, 0.2)
    assert lv is not None
    fins, stats = SF.compute_fins(soup, 0.2, dict(SF._DEFAULTS), None, lv)
    grid, _ = SF.compute_fins(soup, 0.2, dict(SF._DEFAULTS))
    assert stats["tines"] > 0
    assert fins.shape != grid.shape or not np.allclose(fins, grid), "Orca's layers moved no tine"
    want = expected_islands(po, fins)
    res = SF.SupportFinsSlicing().execute(fake_orca.Ctx(po))
    assert res.status is fake_orca.PluginResult.Success, res
    worst = max(L.islands().symmetric_difference(w).area / fake_orca.SCALE ** 2 for L, w in zip(po.layers(), want))
    assert worst < 0.05, f"{res.message}: worst per-layer mismatch {worst:.4f} mm^2"


def test_a_first_layer_or_layer_profile_change_misses_the_cache():
    def run(**layers):
        log = {}
        SF.inject_fins(_po(**layers), dict(SF._DEFAULTS), 0.2, 1e-6, log)
        return log["fin_cache"]
    assert run() == "miss"
    assert run(first_layer_height=0.3) == "miss"
    assert run(first_layer_height=0.3) == "hit"
    assert run(first_layer_height=0.3, print_z_min=0.62) == "hit"   # a raft under it: the same layers
    assert run(first_layer_height=0.25) == "miss"
    assert run(layer_heights=VARIABLE) == "miss"
    assert run() == "hit"


# --- Bridge counterbores (#504) ----------------------------------------------------
FIXTURES = HERE.parents[2] / "tests" / "fixtures"


def _layer_area_mm2(po, z):
    layer = min(po.layers(), key=lambda L: abs(L.slice_z - z))
    assert abs(layer.slice_z - z) < 1e-6, (layer.slice_z, z)
    return sum(s.expolygon.area() for r in layer.regions() for s in r.slices.surfaces) / fake_orca.SCALE ** 2


def _counterbore(config=None, shift=(60.0, 40.0, 0.0)):
    part = trimesh.load(FIXTURES / "counterbore_down.stl")
    tr = np.eye(4)
    tr[:3, 3] = shift
    plain, po = fake_orca.FakePrintObject(part, tr), fake_orca.FakePrintObject(part, tr)
    cap = SF.SupportFinsSlicing()
    cap._config = json.dumps(config or {})
    return plain, po, cap.execute(fake_orca.Ctx(po))


def test_counterbore_steps_come_off_the_slices():
    """On by default: the slot comes off the first layer over the ceiling (5.0-5.2) and
    the rectangle the next; nothing else changes, and no fins go under the ring."""
    plain, po, res = _counterbore()
    assert res.status == fake_orca.PluginResult.Success, res
    assert "1 counterbore bridged in steps" in res.message, res.message
    assert "too shallow" not in res.message, res.message
    slot = _layer_area_mm2(plain, 5.1) - _layer_area_mm2(po, 5.1)
    rect = _layer_area_mm2(plain, 5.3) - _layer_area_mm2(po, 5.3)
    # the slot: the 11 mm recess within the 5.5 mm hole's width (57.8 mm2), less the
    # hole already open there (a 64-gon of radius 2.75: 23.7 mm2)
    hole = 0.5 * 64 * 2.75 ** 2 * np.sin(2 * np.pi / 64)
    assert slot == pytest.approx(57.825 - hole, abs=0.2), slot
    # the rectangle round the hole (5.5 x 5.5): its corners outside the round hole
    assert rect == pytest.approx(30.25 - hole, abs=0.2), rect
    for z in (0.1, 4.9, 5.5, 8.1):
        assert _layer_area_mm2(po, z) == pytest.approx(_layer_area_mm2(plain, z)), z


def test_counterbore_steps_off_in_the_config_keep_the_part():
    plain, po, res = _counterbore({"bridgeCounterbores": False})
    assert "counterbore" not in res.message, res.message
    # as modelled, Auto's traced fins hold the ring: one fin under it
    assert "1 wall" in res.message and "too shallow" not in res.message, res.message
    assert _layer_area_mm2(po, 5.1) == pytest.approx(_layer_area_mm2(plain, 5.1))


def test_counterbore_box_is_on_orcas_settings_page():
    keys = [o["key"] for o in SF.host_schema(SF._engine_ctx(), SF.HOST)["options"]]
    assert "bridgeCounterbores" in keys
    assert "bridgeCounterbores" in SF.SupportFinsSlicing().get_config_ui()


def test_counterbore_steps_on_a_thicker_first_layer():
    """Orca's own layers: with a 0.3 mm first layer the ceiling (5.0) is sliced in the
    layer 4.9-5.1, so the slot is the layer over it (5.1-5.3) and the rectangle the next."""
    part = trimesh.load(FIXTURES / "counterbore_down.stl")
    plain = fake_orca.FakePrintObject(part, np.eye(4), first_layer_height=0.3)
    po = fake_orca.FakePrintObject(part, np.eye(4), first_layer_height=0.3)
    cap = SF.SupportFinsSlicing()
    cap._config = "{}"
    res = cap.execute(fake_orca.Ctx(po))
    assert "1 counterbore bridged in steps" in res.message, res.message
    hole = 0.5 * 64 * 2.75 ** 2 * np.sin(2 * np.pi / 64)
    assert _layer_area_mm2(plain, 5.2) - _layer_area_mm2(po, 5.2) == pytest.approx(57.825 - hole, abs=0.2)
    assert _layer_area_mm2(plain, 5.4) - _layer_area_mm2(po, 5.4) == pytest.approx(30.25 - hole, abs=0.2)
    assert _layer_area_mm2(po, 5.0) == pytest.approx(_layer_area_mm2(plain, 5.0))


def test_counterbore_steps_on_a_cache_hit_follow_the_part():
    SF._FIN_CACHE.clear()
    plain, po, res = _counterbore(shift=(60.0, 40.0, 0.0))
    log = {}
    part = trimesh.load(FIXTURES / "counterbore_down.stl")
    tr = np.eye(4)
    tr[:3, 3] = (130.0, 95.0, 0.0)
    moved = fake_orca.FakePrintObject(part, tr)
    msg = SF.inject_fins(moved, dict(SF._DEFAULTS), 0.2, 1e-6, log)
    assert log["fin_cache"] == "hit" and "1 counterbore bridged in steps" in msg, (log.get("fin_cache"), msg)
    assert _layer_area_mm2(moved, 5.1) == pytest.approx(_layer_area_mm2(po, 5.1), abs=1e-3)
    assert _layer_area_mm2(moved, 5.3) == pytest.approx(_layer_area_mm2(po, 5.3), abs=1e-3)


def test_counterbore_step_that_takes_nothing_off_is_a_warning(monkeypatch):
    part = trimesh.load(FIXTURES / "counterbore_down.stl")
    po = fake_orca.FakePrintObject(part, np.eye(4))
    far = [{"z0": 4.98, "z1": 5.2, "outline": np.array([[500.0, 500.0], [501.0, 500.0], [501.0, 501.0]])}]
    monkeypatch.setattr(SF, "compute_fins_steps", lambda *a: (np.zeros((0, 3, 3)), {"counterbores": 1}, far))
    SF._FIN_CACHE.clear()
    log = {}
    msg = SF.inject_fins(po, dict(SF._DEFAULTS), 0.2, 1e-6, log)
    assert "took nothing off any layer" in msg and log["attention"], msg
    SF._FIN_CACHE.clear()


def test_counterbore_cut_that_fails_leaves_the_layers_and_says_so(monkeypatch):
    plain = fake_orca.FakePrintObject(trimesh.load(FIXTURES / "counterbore_down.stl"), np.eye(4))
    po = fake_orca.FakePrintObject(trimesh.load(FIXTURES / "counterbore_down.stl"), np.eye(4))
    calls = {"n": 0}
    real = fake_orca.ExPolygon.diff_ex

    def flaky(self, other):   # the second layer's cut fails
        calls["n"] += 1
        if calls["n"] > 1:
            raise RuntimeError("clipper")
        return real(self, other)
    monkeypatch.setattr(fake_orca.ExPolygon, "diff_ex", flaky)
    SF._FIN_CACHE.clear()
    log = {}
    msg = SF.inject_fins(po, dict(SF._DEFAULTS), 0.2, 1e-6, log)
    assert "could not be cut" in msg and log["attention"], msg
    for z in (5.1, 5.3):   # worked out first: nothing was cut
        assert _layer_area_mm2(po, z) == pytest.approx(_layer_area_mm2(plain, z)), z


def test_counterbore_step_that_takes_a_whole_region_clears_it():
    layer = fake_orca.Layer(slice_z=5.1, print_z=5.2, height=0.2)
    sq = lambda x0, y0, x1, y1: fake_orca.ExPolygon(np.array([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], dtype=np.int64) * 1_000_000)
    layer.regions()[0].slices.surfaces.append(fake_orca.Surface(fake_orca.SurfaceType.stInternal, sq(0, 0, 1, 1)))
    plan, took = SF.plan_layer_cut(layer, [sq(-1, -1, 2, 2)])
    assert took[0] == pytest.approx(1e12) and plan and plan[0][1] == []
    SF.apply_layer_cut(layer, plan)
    assert layer.regions()[0].slices.surfaces == []


def test_log_is_capped(tmp_path, monkeypatch):
    """The log is written on every slice; it must not grow without end."""
    monkeypatch.setattr(SF, "__file__", str(tmp_path / "support_fins_orca.py"))
    monkeypatch.setattr(SF, "_LOG_MAX", 200)
    log, old = tmp_path / "support_fins_log.jsonl", tmp_path / "support_fins_log.old.jsonl"
    for i in range(50):
        SF._write_log({"n": i, "pad": "x" * 40})
        assert log.stat().st_size < 300
    assert sorted(p.name for p in tmp_path.iterdir()) == [log.name, old.name]
    kept = [json.loads(line)["n"] for f in (old, log) for line in f.read_text().splitlines()]
    assert kept == list(range(kept[0], 50))   # the newest entries, in order, none lost between the two


def test_log_that_cannot_be_set_aside_is_still_written(tmp_path, monkeypatch):
    monkeypatch.setattr(SF, "__file__", str(tmp_path / "support_fins_orca.py"))
    monkeypatch.setattr(SF, "_LOG_MAX", 1)

    def held_open(*_):
        raise PermissionError("held open")
    monkeypatch.setattr(SF.os, "replace", held_open)
    SF._write_log({"n": 1})
    SF._write_log({"n": 2})
    assert len((tmp_path / "support_fins_log.jsonl").read_text().splitlines()) == 2


# ------------------------------------------------------------------ fins past the plate
SWAY = json.dumps({"sway.on": True})
BED = "0x0,256x0,256x256,0x256"


def _tall(*at, name="tall", **kw):
    """A tall box whose only additions are sway braces, 25.5 mm each way, at each (x, y)."""
    import trimesh
    box = trimesh.creation.box((10, 10, 150))
    po = fake_orca.FakePrintObject(box, rot_x(0, (0, 0, 75)), name=name, **kw)
    return po.place(*at)


def _plate_cap(config=SWAY):
    cap = SF.SupportFinsSlicing()
    cap._config = config
    ORCA.notifications.clear()
    return cap


def _plate_slice(cap, parts, area=BED, slice_parts=True):
    """One slicing job: posSlice for the parts (not for a move), then psSkirtBrim."""
    ORCA.project = [po.model_object() for po in parts]
    cap.on_lifecycle_event(ORCA.LifecycleEvent.SliceStarted, fake_orca.LifecycleEventContext())
    if slice_parts:
        for po in parts:
            cap.execute(fake_orca.Ctx(po))
    cap.execute(fake_orca.Ctx(None, fake_orca.Step.psSkirtBrim, fake_orca.FakePrint(parts, area)))
    ORCA.notifications.clear()
    _complete(cap)
    text = "\n".join(t for _, t in ORCA.notifications)
    return [line for line in text.split("\n") if "plate" in line]


def test_braces_past_the_plate_edge_say_which_side_and_how_far():
    cap, po = _plate_cap(), _tall((10, 128))
    lines = _plate_slice(cap, [po])
    assert lines == ["Support Fins: the fins, pad or sway braces on tall go past the plate's left edge. "
                     "Move it at least 21 mm to the right and slice again."]
    assert ORCA.notifications[0][0] == ORCA.host.ui.NotificationLevel.WarningNotificationLevel


def test_the_stated_move_clears_it_without_a_new_part_slice():
    cap, po = _plate_cap(), _tall((10, 250))
    lines = _plate_slice(cap, [po])
    assert "left and back edges" in lines[0]
    assert "21 mm to the right and 25 mm toward the front" in lines[0]
    po.place((10 + 21, 250 - 25))
    assert _plate_slice(cap, [po], slice_parts=False) == []


def test_it_is_said_again_only_while_still_true():
    cap, po = _plate_cap(), _tall((10, 128))
    assert _plate_slice(cap, [po]) and _plate_slice(cap, [po], slice_parts=False)
    po.place((128, 128))
    assert _plate_slice(cap, [po], slice_parts=False) == []


def test_a_part_in_the_middle_is_not_warned_about():
    assert _plate_slice(_plate_cap(), [_tall((128, 128))]) == []


def test_every_copy_is_checked_where_it_is():
    lines = _plate_slice(_plate_cap(), [_tall((128, 128), (128, 250))])
    assert len(lines) == 1 and "on a copy of tall" in lines[0] and "back edge" in lines[0]


def test_an_identical_object_orca_slices_only_once_is_still_checked():
    cap, a, b = _plate_cap(), _tall((128, 128), name="a"), _tall((128, 250), name="b")
    cap.on_lifecycle_event(ORCA.LifecycleEvent.SliceStarted, fake_orca.LifecycleEventContext())
    cap.execute(fake_orca.Ctx(a))
    cap.execute(fake_orca.Ctx(None, fake_orca.Step.psSkirtBrim, fake_orca.FakePrint([a, b])))
    ORCA.project = [a.model_object(), b.model_object()]
    _complete(cap)
    assert any("on b go past" in t for _, t in ORCA.notifications)


@pytest.mark.parametrize("at,move", [((10 + 307.2, 128), "21 mm to the right"),
                                     ((128, 250 - 307.2), "25 mm toward the front")])
def test_another_plate_is_measured_from_its_own_corner(at, move):
    lines = _plate_slice(_plate_cap(), [_tall(at)])
    assert len(lines) == 1 and move in lines[0]
    centre = tuple(np.add(at, (21, 0) if at[0] > 256 else (0, -25)))
    assert _plate_slice(_plate_cap(), [_tall(centre)]) == []


def test_a_round_bed_is_judged_by_its_outline():
    round_bed = ",".join(f"{100 * np.cos(a):.3f}x{100 * np.sin(a):.3f}" for a in np.linspace(0, 2 * np.pi, 73)[:-1])
    cap, po = _plate_cap(), _tall((60, 60))
    lines = _plate_slice(cap, [po], area=round_bed)
    assert len(lines) == 1 and "plate's edge" in lines[0]
    assert "to the left and" in lines[0] and "toward the front" in lines[0]
    area = SF.parse_area(round_bed)
    fins = _tall_outline(po)
    move = SF.move_for(area, fins + (60, 60))
    assert SF._room(area, fins + (60, 60) + move)[1].min() >= -0.05


def _tall_outline(po):
    return SF._OFF_PLATE._parts[po.id()][1][1]


def test_too_wide_for_the_plate_says_it_does_not_fit():
    lines = _plate_slice(_plate_cap(), [_tall((30, 30))], area="0x0,60x0,60x60,0x60")
    assert len(lines) == 1 and "don't fit on the plate" in lines[0] and "Move" not in lines[0]


@pytest.mark.parametrize("po,area", [
    (lambda: _tall((10, 128)), None),                               # no printable_area
    (lambda: _tall((10, 128)), "nonsense"),
    (lambda: _tall((2, 128)), BED),                                 # the part itself is off
    (lambda: _tall((600, 128)), "1x1,257x1,257x257,1x257"),         # plate 2 of an offset bed
])
def test_what_cannot_be_read_is_logged_not_guessed(po, area, monkeypatch):
    lines = []
    monkeypatch.setattr(SF, "_write_log", lines.append)
    assert _plate_slice(_plate_cap(), [po()], area=area) == []
    assert any("off_plate" in e for e in lines)


def test_an_instance_orca_reports_itself_is_left_to_orca():
    po = _tall((2, 128))
    po.model_object().instances()[0].printable = False
    assert _plate_slice(_plate_cap(), [po]) == []


def test_fins_off_or_supports_on_say_nothing_about_the_plate():
    cap, po = _plate_cap(), _tall((10, 128))
    assert _plate_slice(cap, [po])
    cap._config = json.dumps({"sway.on": True, "enabled": False})
    assert _plate_slice(cap, [po], slice_parts=False) == []
    cap._config = SWAY
    po._cfg["enable_support"] = "1"
    assert not any("sway" in line for line in _plate_slice(cap, [po]))


def _twins(supports):
    pair = _tall((128, 250), name="a"), _tall((128, 250), name="b")
    for po in pair:
        po._cfg["enable_support"] = supports
    return pair


def test_an_old_parts_outline_never_warns_a_new_finless_pair():
    cap, old = _plate_cap(), _tall((128, 250))
    assert _plate_slice(cap, [old])
    a, b = _twins("0")
    cap._config = json.dumps({"sway.on": True, "apply_to": "default"})
    for po in (a, b):
        po._cfg["enable_support"] = "1"
    cap.execute(fake_orca.Ctx(a))   # Orca slices the pair once
    cap.execute(fake_orca.Ctx(None, fake_orca.Step.psSkirtBrim, fake_orca.FakePrint([a, b])))
    ORCA.project = [a.model_object(), b.model_object()]
    ORCA.notifications.clear()
    _complete(cap)
    assert not any("plate" in t for _, t in ORCA.notifications)


def test_a_finless_slice_clears_the_shape_for_copies_that_share_it():
    """Same shape and supports, sliced again without fins (the pad and braces turned off)."""
    cap, old = _plate_cap(), _tall((128, 250))
    assert _plate_slice(cap, [old])
    a, b = _twins("0")
    cap._config = json.dumps({"sway.on": False, "bedPad": False})
    cap.execute(fake_orca.Ctx(a))
    cap.execute(fake_orca.Ctx(None, fake_orca.Step.psSkirtBrim, fake_orca.FakePrint([a, b])))
    ORCA.project = [a.model_object(), b.model_object()]
    ORCA.notifications.clear()
    _complete(cap)
    assert not any("plate" in t for _, t in ORCA.notifications)


def test_a_copy_that_had_its_own_slice_follows_the_one_it_now_shares():
    cap, (a, b) = _plate_cap(), _twins("0")
    assert len(_plate_slice(cap, [a, b])) == 2
    for po in (a, b):   # supports on: a is sliced again, b now shares that slice
        po._cfg["enable_support"] = "1"
    cap.execute(fake_orca.Ctx(a))
    cap.execute(fake_orca.Ctx(None, fake_orca.Step.psSkirtBrim, fake_orca.FakePrint([a, b])))
    ORCA.project = [a.model_object(), b.model_object()]
    ORCA.notifications.clear()
    _complete(cap)
    assert not any("plate" in t for _, t in ORCA.notifications)


def test_supports_turned_on_after_the_fins_still_warns():
    cap, po = _plate_cap(), _tall((10, 128))
    assert _plate_slice(cap, [po])
    po._cfg["enable_support"] = "1"   # Orca reruns the support step, not posSlice
    cap.execute(fake_orca.Ctx(po, fake_orca.Step.posSupportMaterial))
    assert _plate_slice(cap, [po], slice_parts=False)


def test_a_supports_on_twin_does_not_take_the_warning_from_a_finned_one():
    cap, (a, b) = _plate_cap(), _twins("0")
    cap._config = json.dumps({"sway.on": True, "apply_to": "default"})
    b._cfg["enable_support"] = "1"
    lines = _plate_slice(cap, [a, b])
    assert len(lines) == 1 and "on a go past" in lines[0]


def _skirt_then_complete(cap, po, code):
    cap.on_lifecycle_event(ORCA.LifecycleEvent.SliceStarted, fake_orca.LifecycleEventContext())
    cap.execute(fake_orca.Ctx(po))
    cap.execute(fake_orca.Ctx(None, fake_orca.Step.psSkirtBrim, fake_orca.FakePrint([po])))
    ORCA.project = [po.model_object()]
    return "\n".join(t for _, t in _complete(cap, code))


def test_a_slice_that_fails_at_export_still_warns():
    text = _skirt_then_complete(_plate_cap(), _tall((10, 128)), ORCA.LifecycleEvtCode.Error)
    assert "go past the plate" in text


@pytest.mark.parametrize("moved", [False, True])
def test_a_cancelled_slice_warns_on_the_next_one_if_still_true(moved):
    cap, po = _plate_cap(), _tall((10, 128))
    assert _skirt_then_complete(cap, po, ORCA.LifecycleEvtCode.Warn) == ""
    if moved:   # Orca reruns psSkirtBrim for a move
        po.place((128, 128))
        assert _plate_slice(cap, [po], slice_parts=False) == []
    else:       # and doesn't otherwise
        cap.on_lifecycle_event(ORCA.LifecycleEvent.SliceStarted, fake_orca.LifecycleEventContext())
        assert "go past the plate" in _complete(cap)[0][1]
        assert _complete(cap) == []


def test_a_part_deleted_after_a_cancelled_slice_is_not_named():
    cap, po = _plate_cap(), _tall((10, 128))
    _skirt_then_complete(cap, po, ORCA.LifecycleEvtCode.Warn)
    ORCA.project = []
    assert _complete(cap) == []


def test_a_big_outline_is_the_same_hull_as_every_point_of_it():
    rng = np.random.default_rng(1)
    disc = rng.normal(size=(200000, 2)) * (30, 10)
    ring = np.c_[np.cos(a := np.linspace(0, 6.28, 5000)), np.sin(a)] * 100
    for pts in (disc, ring, np.r_[disc, disc], np.c_[disc[:, 0], disc[:, 0]]):
        got = SF.hull(pts)
        want = SF.hull.__globals__["_outer"]
        SF.hull.__globals__["_outer"] = lambda p: p
        try:
            every = SF.hull(pts)
        finally:
            SF.hull.__globals__["_outer"] = want
        assert np.array_equal(got, every)


def test_a_failing_check_never_costs_the_fins_or_the_slice(monkeypatch):
    lines = []
    monkeypatch.setattr(SF, "_write_log", lines.append)
    monkeypatch.setattr(SF._OFF_PLATE, "record", lambda *a: 1 / 0)
    cap, po = _plate_cap(), _tall((10, 128))
    cap.execute(fake_orca.Ctx(po))
    assert lines[-1]["layers_touched"] > 0 and "ZeroDivisionError" in lines[-1]["off_plate_error"]
    monkeypatch.setattr(SF._OFF_PLATE, "check", lambda *a: 1 / 0)
    out = cap.execute(fake_orca.Ctx(None, fake_orca.Step.psSkirtBrim, fake_orca.FakePrint([po])))
    assert out.status == ORCA.PluginResult.Success and "ZeroDivisionError" in lines[-1]["off_plate_error"]


def test_fins_and_pad_past_the_edge_are_warned_about_with_default_settings():
    import trimesh
    slab = trimesh.creation.box((60, 20, 6))
    turn = trimesh.transformations.rotation_matrix(np.radians(35), [0, 1, 0])
    po = fake_orca.FakePrintObject(slab, turn, name="slab").place((128, 10.5))   # part 0.5 mm in
    lines = _plate_slice(_plate_cap("{}"), [po])
    assert len(lines) == 1 and "front edge" in lines[0] and "toward the back" in lines[0]
    move = int(lines[0].split("at least ")[1].split(" mm")[0])
    po.place((128, 10.5 + move))
    assert _plate_slice(_plate_cap("{}"), [po]) == []
