# SPDX-License-Identifier: GPL-3.0-or-later
"""The part in, fin objects out. No fin geometry is computed here: the website's
engine runs in V8 (mini-racer, installed from the extension's wheel) through the
shared Python host, plugins/shared/py/supportfins_host.py.

Frames: the engine takes the part in millimetres, z up, as it sits in the scene --
the bed is the world XY plane at the part's lowest point, so the part prints the way
it sits. Blender units become millimetres through the scene's unit scale (Unit
Scale 0.001 = 1 unit is 1 mm, the usual 3D-printing setup).

Fins are objects parented to the part, one per wall / brace / pad (the engine's
`pieces`), so any one can be selected, hidden or deleted. Each carries:
  sf_role  'fin' (Generate's), 'drawn' (Draw wall), 'overhangs' (the site's red and
           amber faces, so an overhang nothing holds is shown, not hidden), 'steps'
           (Bridge counterbores: the hidden cutter of the part's STEPS_MOD Boolean)
  sf_a/sf_b  a drawn wall's ends, in the part's local coordinates, so Generate can
             rebuild it for the part's current pose (the site's rebuildDrawn)
The part carries sf_report (the result line, after Generate) and sf_matrix /
sf_settings / sf_mesh (the pose, settings + unit scale, and a mesh fingerprint its
fins were built for -- set by Generate or the first drawn wall -- to tell the user
when the fins are out of date).
"""
import json
import pathlib

import bpy
import numpy as np
from mathutils import Vector

from . import schema, supportfins_host as host

HERE = pathlib.Path(__file__).resolve().parent
SCHEMA = json.loads((HERE / "options.json").read_text(encoding="utf-8"))
SPECS = schema.specs(SCHEMA)
FIN_COLOR = (0.15, 0.45, 0.95, 1.0)
DRAWN_COLOR = (0.95, 0.55, 0.1, 1.0)
OVER_COLOR = (0.9, 0.04, 0.02, 1.0)    # the site's red: overhangs the fins hold
SMALL_COLOR = (0.95, 0.65, 0.1, 1.0)   # the site's amber: past the angle, too small to fin
STEPS_COLOR = (0.6, 0.6, 0.6, 1.0)
# Bridge counterbores (#504): the engine's steps, subtracted from the part by a Boolean
# modifier last on its stack, so the part prints the stepped bridging trick and stays
# as modelled underneath (turn the modifier off, or Clear fins, to see it).
STEPS_MOD = "Support Fins counterbore steps"
HOST = "blender"   # this extension's name in options.json's hosts lists
KIND_NAMES = {"prop": "wall", "sway": "sway brace", "pad": "bed pad", "wedge": "wedge"}

_ctx = None


def ctx():
    """The V8 context with the engine bundle (started once, ~0.1 s). With V8's JIT:
    Blender's macOS app is signed to allow it (com.apple.security.cs.allow-jit), and
    jitless is ~25x slower on a big part. A Blender build without that entitlement
    would crash on JIT memory rather than fall back: check it on new major versions
    (codesign -d --entitlements - Blender.app)."""
    global _ctx
    if _ctx is None:
        _ctx = host.host_engine((HERE / "fins_engine.js").read_text(encoding="utf-8"), jit=True)
    return _ctx


# ---- the part --------------------------------------------------------------

def mm_per_unit(scene):
    # Unit Scale is a float32: 0.001 reads back as 0.0010000000475. Keep its 7 real
    # digits, so a 1:1 mm scene is exactly 1 and adds no float noise of its own
    # (tine placement moves under 1e-13 mm, plugins/shared/ENGINE-SENSITIVITY.md).
    return float(f"{scene.unit_settings.scale_length * 1000.0:.7g}")


def is_part(obj):
    return obj is not None and obj.type == "MESH" and not obj.get("sf_role")


def part_for(obj):
    """What a selection means: a fin stands for its part."""
    if obj is not None and obj.get("sf_role") and is_part(obj.parent):
        return obj.parent
    return obj if is_part(obj) else None


def steps_modifier(obj):
    mod = obj.modifiers.get(STEPS_MOD)
    return mod if mod is not None and mod.type == "BOOLEAN" else None


def part_soup(obj, context, modelled=False):
    """The part as the engine takes it: (M,3,3) float64 triangles, world, mm, with
    modifiers applied. Mirrored transforms keep their winding outward. `modelled`:
    without the counterbore steps (STEPS_MOD), as the engine must see the part."""
    mod = steps_modifier(obj) if modelled else None
    if mod is not None and mod.show_viewport:
        mod.show_viewport = False
        context.view_layer.update()
        try:
            return part_soup(obj, context)
        finally:
            mod.show_viewport = True
            context.view_layer.update()
    ev = obj.evaluated_get(context.evaluated_depsgraph_get())
    me = ev.to_mesh()
    try:
        me.calc_loop_triangles()
        co = np.empty(len(me.vertices) * 3, dtype=np.float32)
        me.vertices.foreach_get("co", co)
        tri = np.empty(len(me.loop_triangles) * 3, dtype=np.int32)
        me.loop_triangles.foreach_get("vertices", tri)
        m = np.array(ev.matrix_world, dtype=np.float64)
    finally:
        ev.to_mesh_clear()
    if not len(tri):
        raise ValueError(f"{obj.name} has no faces")
    world = co.reshape(-1, 3).astype(np.float64) @ m[:3, :3].T + m[:3, 3]
    soup = world[tri.reshape(-1, 3)] * mm_per_unit(context.scene)
    if np.linalg.det(m[:3, :3]) < 0:
        soup = soup[:, [0, 2, 1]]
    if not np.isfinite(soup).all():
        raise ValueError(f"{obj.name} has a vertex that isn't a number")
    return soup


def size_mm(obj, context):
    """The part's world size in mm (x, y, z), from its bounding box."""
    m = obj.matrix_world
    pts = np.array([tuple(m @ Vector(c)) for c in obj.bound_box])
    return (pts.max(axis=0) - pts.min(axis=0)) * mm_per_unit(context.scene)


# ---- settings --------------------------------------------------------------

def dialog_values(scene):
    s = scene.support_fins
    return schema.dialog_values(SCHEMA, lambda name: getattr(s, name))


def engine_options(scene):
    """The panel's values, checked by the engine (supportfins_host.host_options)."""
    return host.host_options(ctx(), dialog_values(scene), HOST)


def settings_key(scene):
    # the unit scale too: the same part at another scale is another size in mm
    return json.dumps({**dialog_values(scene), "mmPerUnit": mm_per_unit(scene)}, sort_keys=True)


def matrix_key(obj):
    return json.dumps([round(x, 9) for row in obj.matrix_world for x in row])


def mesh_key(obj, context):
    """A cheap fingerprint of the part's evaluated mesh (count + coordinate sums), to
    notice an edit made before the file was saved and reopened."""
    ev = obj.evaluated_get(context.evaluated_depsgraph_get())
    me = ev.to_mesh()
    try:
        co = np.empty(len(me.vertices) * 3, dtype=np.float32)
        me.vertices.foreach_get("co", co)
    finally:
        ev.to_mesh_clear()
    sums = co.reshape(-1, 3).astype(np.float64).sum(axis=0) if len(co) else np.zeros(3)
    return json.dumps([len(co) // 3] + [round(float(v), 4) for v in sums])


def stamp(part, context):
    """Record what the part's fins are built for: its pose, settings and mesh."""
    part["sf_matrix"] = matrix_key(part)
    part["sf_settings"] = settings_key(context.scene)
    part["sf_mesh"] = mesh_key(part, context)


def out_of_date(part, scene):
    """Why the fins (auto or drawn) no longer match the part's pose or the settings,
    or None. Edits to the mesh itself are caught by ui.py's handlers."""
    if "sf_matrix" not in part:
        return None
    if part.get("sf_matrix") != matrix_key(part):
        return "the part moved"
    if part.get("sf_settings") != settings_key(scene):
        return "the settings changed"
    return None


# ---- fin objects -----------------------------------------------------------

def children(part, roles):
    return [o for o in part.children if o.get("sf_role") in roles]


def remove(obj):
    data = obj.data
    bpy.data.objects.remove(obj, do_unlink=True)
    if data is not None and data.users == 0:
        bpy.data.meshes.remove(data)


def set_hidden(obj, hidden):
    """hide_set, for an object that may sit in a collection the view layer excludes
    (hide_set raises there; it's hidden anyway)."""
    try:
        obj.hide_set(hidden)
    except RuntimeError:     # (Blender still prints its "can't be hidden" line)
        pass


def _material(name, color):
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    mat.diffuse_color = color
    return mat


def _mesh(name, tris_mm, scene, role, color, material=None):
    """(K,3,3) world-mm triangles -> a mesh in world Blender units. Vertices are
    welded only where they are identical: no tolerance that could close a print gap."""
    verts, inverse = np.unique(np.ascontiguousarray(tris_mm.reshape(-1, 3)), axis=0, return_inverse=True)
    faces = inverse.reshape(-1, 3)
    faces = faces[(faces[:, 0] != faces[:, 1]) & (faces[:, 1] != faces[:, 2]) & (faces[:, 0] != faces[:, 2])]
    me = bpy.data.meshes.new(name)
    me.from_pydata((verts / mm_per_unit(scene)).tolist(), [], faces.tolist())
    me.update()
    # one material per colour: _material repaints a shared one
    me.materials.append(_material("Support Fins " + (material or role), color))
    return me


def mesh_object(name, tris_mm, part, scene, role, color, material=None):
    """(K,3,3) world-mm triangles -> an object parented to `part`, left where it is."""
    obj = bpy.data.objects.new(name, _mesh(name, tris_mm, scene, role, color, material))
    for c in part.users_collection:
        c.objects.link(obj)
    obj.parent = part
    obj.matrix_parent_inverse = part.matrix_world.inverted()
    obj["sf_role"] = role
    obj.color = color
    return obj


def generate(part, context):
    """Replace the part's fins with the engine's for its current pose and settings,
    rebuild its drawn walls the same way, refresh the red overhang faces. Returns
    the report line."""
    scene = context.scene
    soup = part_soup(part, context, modelled=True)
    options = engine_options(scene)
    # Every engine call first: if one fails, the scene is still as it was.
    fins, stats, pieces, over, small, steps = host.host_compute_pieces(ctx(), soup, options, with_steps=True)
    drawn = [(wall, drawn_wall_tris(wall, part, soup, options, scene)) for wall in children(part, {"drawn"})]

    for o in children(part, {"fin", "overhangs"}):
        remove(o)
    clear_steps(part)
    if steps:
        add_steps(part, np.concatenate([c["triangles"] for c in steps]), scene)
    for p in pieces:
        tris = np.concatenate([fins[a:b] for a, b in p["ranges"]])
        if len(tris):
            label = KIND_NAMES.get(p["kind"], p["kind"])
            mesh_object(f"{part.name} {label} {p['id']}" if p["kind"] != "pad" else f"{part.name} {label}",
                        tris, part, scene, "fin", FIN_COLOR)

    problems = []
    for wall, (tris, info) in drawn:
        if tris is None:
            problems.append(f"{wall.name}: {info}")
        restand_drawn(wall, part, tris, scene)

    for faces, label, color in ((over, "overhangs", OVER_COLOR), (small, "too small to fin", SMALL_COLOR)):
        if len(faces):
            o = mesh_object(f"{part.name} {label}", soup[faces], part, scene, "overhangs", color, label)
            o.hide_select = True
            o.hide_render = True
            o.show_in_front = True
            set_hidden(o, not scene.support_fins.show_overhangs)

    report = host.host_report(stats)
    if problems:
        report += "; drawn walls not built: " + "; ".join(problems)
    context.view_layer.update()      # the fingerprint is of the part as it prints
    if steps and volume_mm3(soup) - volume_mm3(part_soup(part, context)) < 1e-3:
        # an Exact Boolean that fails (a mesh that isn't closed, say) leaves the part whole
        report += ("; the counterbore steps didn't cut (Blender's Boolean gave the part back whole), "
                   "so the ring prints with nothing under it: untick Bridge counterbores, or close the mesh")
    part["sf_report"] = report
    stamp(part, context)
    return report


def volume_mm3(soup):
    """A closed soup's volume (mm^3, signed by winding)."""
    return float(np.einsum("ij,ij->i", soup[:, 0], np.cross(soup[:, 1], soup[:, 2])).sum() / 6)


def add_steps(part, tris_mm, scene):
    """The steps as the hidden cutter of a Boolean on the part, last on its stack."""
    cutter = mesh_object(f"{part.name} counterbore steps", tris_mm, part, scene, "steps", STEPS_COLOR)
    cutter.display_type = "WIRE"
    cutter.hide_render = True
    cutter.hide_select = True
    set_hidden(cutter, True)
    mod = part.modifiers.new(STEPS_MOD, "BOOLEAN")
    mod.operation = "DIFFERENCE"
    mod.solver = "EXACT"
    # the two steps of a counterbore overlap (the rectangle starts under the slot's
    # top) and are one mesh: Exact ignores a self-intersecting cutter without this
    mod.use_self = True
    mod.object = cutter
    return cutter


def clear_steps(part):
    """Take the counterbore steps off: the part is as modelled again."""
    mod = steps_modifier(part)
    if mod is not None:
        part.modifiers.remove(mod)
    for o in children(part, {"steps"}):
        remove(o)


# ---- Draw mode -------------------------------------------------------------

def draw_wall(part, a_world, b_world, context):
    """A wall from a to b (world coordinates, Blender units: where the clicks hit the
    part). Returns (the wall object, None), or (None, the engine's reason)."""
    scene = context.scene
    k = mm_per_unit(scene)
    soup = part_soup(part, context, modelled=True)
    tris, info = host.host_draw_wall(ctx(), soup, [v * k for v in a_world], [v * k for v in b_world],
                                     engine_options(scene))
    if tris is None:
        return None, info
    n = part.get("sf_drawn", 0) + 1
    part["sf_drawn"] = n
    wall = mesh_object(f"{part.name} drawn wall {n}", tris, part, scene, "drawn", DRAWN_COLOR)
    inv = part.matrix_world.inverted()
    wall["sf_a"] = list(inv @ Vector(a_world))
    wall["sf_b"] = list(inv @ Vector(b_world))
    if "sf_matrix" not in part:
        # A drawn wall is for this pose too: moving the part now must say so, Generate
        # or not. (If Generate's fins are already out of date, they stay that way.)
        stamp(part, context)
    return wall, None


def drawn_wall_tris(wall, part, soup, options, scene):
    """A drawn wall for the part's current pose: host_draw_wall's (tris, stats), or
    (None, why it can't be built any more)."""
    k = mm_per_unit(scene)
    a = part.matrix_world @ Vector(wall["sf_a"])
    b = part.matrix_world @ Vector(wall["sf_b"])
    return host.host_draw_wall(ctx(), soup, [v * k for v in a], [v * k for v in b], options)


def restand_drawn(wall, part, tris, scene):
    """Give the drawn wall its new triangles; with None, empty and hide it (kept: its
    ends are in sf_a / sf_b, so it comes back when the part is turned back, and no
    old-pose wall is left for Blender's own STL export to pick up)."""
    old = wall.data
    name = old.name
    if tris is None:
        wall["sf_unbuilt"] = True
        set_hidden(wall, True)
        tris = np.empty((0, 3, 3))
    wall.data = _mesh(name + " (new)", tris, scene, "drawn", DRAWN_COLOR)
    if old.users == 0:
        bpy.data.meshes.remove(old)
    wall.data.name = name
    wall.matrix_parent_inverse = part.matrix_world.inverted()
    wall.matrix_basis.identity()
    if not len(wall.data.polygons):
        return
    if wall.get("sf_unbuilt"):           # hidden because it didn't fit; a wall the user
        del wall["sf_unbuilt"]           # hid stays hidden
        set_hidden(wall, False)


# ---- export ----------------------------------------------------------------

def export_meshes(part, context):
    """[(name, vertices mm, faces)] for the part and every visible fin, world frame."""
    out = []
    # (a drawn wall that no longer fits is empty, even if the user unhid it)
    for obj in [part] + [o for o in children(part, {"fin", "drawn"}) if o.visible_get() and len(o.data.polygons)]:
        soup = part_soup(obj, context)
        verts, inverse = np.unique(soup.reshape(-1, 3), axis=0, return_inverse=True)
        faces = inverse.reshape(-1, 3)
        # a 3MF triangle must have three different vertices: drop ones the weld closed
        faces = faces[(faces[:, 0] != faces[:, 1]) & (faces[:, 1] != faces[:, 2]) & (faces[:, 0] != faces[:, 2])]
        if len(faces):                  # an object with no triangles isn't valid 3MF
            out.append((obj.name, verts.tolist(), faces.tolist()))
    return out
