"""Cura plugin tests that don't need Cura: the frame mapping, and the part -> engine
-> fins round trip through it.

    python3 plugins/cura/build.py && python3 -m pytest -q plugins/cura/tests/

The Cura glue (menu, Job, scene operations, undo) is checked in the real Cura with
SupportFins/devrun.py; see plugins/cura/README.md.
"""
import importlib.util
import math
import pathlib

import numpy as np
import pytest

HERE = pathlib.Path(__file__).resolve().parent
BUILT = HERE.parent / "build" / "SupportFins"
ROOT = HERE.parent.parent.parent


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


# frames.py has no Cura imports, so it loads on its own (the package __init__ doesn't)
frames = load("sf_frames", HERE.parent / "SupportFins" / "frames.py")


def rot_x(deg):
    c, s = math.cos(math.radians(deg)), math.sin(math.radians(deg))
    return np.array([[1, 0, 0], [0, c, -s], [0, s, c]])


def lbracket():
    data = (ROOT / "prototype" / "stress" / "models" / "lbracket.stl").read_bytes()
    n = int(np.frombuffer(data, dtype="<u4", count=1, offset=80)[0])
    rec = np.frombuffer(data, dtype=np.dtype([("n", "<f4", 3), ("v", "<f4", (3, 3)), ("a", "<u2")]),
                        count=n, offset=84)
    return rec["v"].astype(np.float64)


def test_frames_round_trip():
    p = np.random.default_rng(1).normal(size=(50, 3)) * 40
    assert np.allclose(frames.cura_from_engine(frames.engine_from_cura(p)), p)
    # engine up (+z) is Cura up (+y)
    assert np.allclose(frames.cura_from_engine([0, 0, 1]), [0, 1, 0])


def test_a_tilt_about_x_is_the_same_angle_in_both_frames():
    p = np.random.default_rng(2).normal(size=(20, 3))
    tilted_in_cura = frames.cura_from_engine(p) @ rot_x(35).T
    assert np.allclose(frames.engine_from_cura(tilted_in_cura), p @ rot_x(35).T)


def test_the_mapping_keeps_winding():
    # a proper rotation (det +1): outward normals stay outward, so Cura shades fins right
    m = np.stack([frames.cura_from_engine(e) for e in np.eye(3)])
    assert np.isclose(np.linalg.det(m), 1.0)


def test_indexed_and_soup_meshes_give_the_same_soup():
    tris = np.random.default_rng(3).normal(size=(8, 3, 3))
    verts = tris.reshape(-1, 3)
    idx = np.arange(len(verts)).reshape(-1, 3)
    assert np.allclose(frames.part_soup(verts, idx), frames.part_soup(verts))


def test_fins_mesh_is_centred_on_its_node():
    fins = np.random.default_rng(4).normal(size=(10, 3, 3)) * 10 + [100, -30, 7]
    verts, idx, centre = frames.fins_mesh(fins)
    assert verts.dtype == np.float32 and idx.shape == (10, 3)
    assert np.allclose((verts.min(axis=0) + verts.max(axis=0)) / 2, 0, atol=1e-4)
    assert np.allclose(verts + centre, frames.cura_from_engine(fins.reshape(-1, 3)), atol=1e-4)


@pytest.fixture(scope="module")
def host():
    if not (BUILT / "fins_engine.js").exists():
        pytest.skip("run plugins/cura/build.py first")
    mod = load("sf_host", BUILT / "supportfins_host.py")
    ctx = mod.host_engine((BUILT / "fins_engine.js").read_text(encoding="utf-8"))
    return mod, ctx


def test_a_part_on_curas_plate_gets_the_sites_fins(host):
    mod, ctx = host
    # lbracket tilted 35 deg about X and parked off-centre on Cura's plate (Y up)
    engine_part = lbracket() @ rot_x(35).T
    engine_part[..., 2] -= engine_part[..., 2].min()
    cura_part = frames.cura_from_engine(engine_part) + [60, 0, -25]
    soup = frames.part_soup(cura_part.reshape(-1, 3))
    fins, stats = mod.host_compute(ctx, soup, {"layerHeight": 0.2})
    assert (stats["braces"], stats["tines"]) == (5, 28)      # the site's result
    verts, _, centre = frames.fins_mesh(fins)
    world = verts + centre
    assert abs(world[:, 1].min()) < 1e-3                    # the pad is on the plate
    # and under the part, not at the origin
    assert abs((world[:, 0].min() + world[:, 0].max()) / 2 - 60) < 5
    assert mod.host_report(stats) == "5 walls, 28 tines"


def test_curas_layers_go_to_the_engine_when_the_first_layer_differs():
    lv = frames.layer_levels(0.3, 0.2, 5.0)
    assert lv[:4] == [0.0, 0.3, 0.5, 0.7] and lv[-1] >= 5.4
    assert all(b > a for a, b in zip(lv, lv[1:]))
    # the uniform grid the engine assumes anyway: nothing to send, fins as before
    assert frames.layer_levels(0.2, 0.2, 5.0) is None
    # layers Cura only knows while slicing, or under a raft: as before too
    assert frames.layer_levels(0.3, 0.2, 5.0, adaptive=True) is None
    assert frames.layer_levels(0.3, 0.2, 5.0, raft=True) is None


def test_a_counterbore_on_curas_plate_comes_back_as_steps_to_cut(host):
    """Bridge counterbores, on by default in Cura's settings: no fins under the ring,
    and the steps (the cutting mesh's solids) under the part on Cura's plate."""
    import json
    mod, ctx = host
    from trimesh import load as tload
    part = np.asarray(tload(HERE.parents[2] / "tests" / "fixtures" / "counterbore_down.stl").triangles)
    cura_part = frames.cura_from_engine(part) + [40, 0, -30]
    soup = frames.part_soup(cura_part.reshape(-1, 3))
    schema = json.loads((HERE.parent / "build" / "SupportFins" / "options.json").read_text(encoding="utf-8"))
    values = {o["key"]: o["default"] for o in schema["options"]}
    assert values["bridgeCounterbores"] is True, "Cura's dialog shows the box, ticked"
    values["layerHeight"] = 0.2
    options = mod.host_options(ctx, {k: v for k, v in values.items() if k != "nozzle"}, "cura")
    fins, stats, steps = mod.host_compute_steps(ctx, soup, options)
    assert stats["counterbores"] == 1 and len(fins) == 0 and not stats.get("unserved")
    assert mod.host_report(stats) == "0 walls, 0 tines; 1 counterbore bridged in steps"
    verts, _, centre = frames.fins_mesh(np.concatenate([c["triangles"] for c in steps]))
    world = verts + centre
    assert abs(world[:, 1].min() - 4.98) < 1e-3 and abs(world[:, 1].max() - 5.4) < 1e-3   # Cura's Y is up
    assert abs((world[:, 0].min() + world[:, 0].max()) / 2 - 40) < 1e-3                    # under the part
    assert abs((world[:, 2].min() + world[:, 2].max()) / 2 + 30) < 1e-3


def test_curas_steps_land_on_the_layer_cura_prints_over_a_mid_layer_ceiling(host):
    """A 0.3 mm first layer puts the 5.0 ceiling on the middle of 4.9-5.1, which
    CuraEngine prints (checked with CuraEngine 5.13): the slot is that layer."""
    mod, ctx = host
    from trimesh import load as tload
    part = np.asarray(tload(HERE.parents[2] / "tests" / "fixtures" / "counterbore_down.stl").triangles)
    options = mod.host_options(ctx, {"layerHeight": 0.2, "bridgeCounterbores": True}, "cura")
    options["levels"] = frames.layer_levels(0.3, 0.2, 15.0)
    options["ceilingOnMiddle"] = "solid"
    _, _, steps = mod.host_compute_steps(ctx, part, options)
    assert [round(c["z1"], 6) for c in steps] == [5.1, 5.3]
