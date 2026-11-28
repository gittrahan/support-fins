#!/usr/bin/env python3
"""Downward counterbore fixtures for tests/counterbore.test.js (#504).

counterbore_down.stl   30 x 30 x 15 block on the plate, an 11 mm, 5 mm deep recess in
                       its underside narrowing into a 5.5 mm screw hole through the top:
                       the ring is level, 5 mm over the plate -- stepped
Lookalikes, left as modelled:
counterbore_shelf.stl  a shelf 5 mm up with a 5.5 mm hole through it: its underside
                       faces down round the hole, but its outer edge goes UP
counterbore_blind.stl  the recess with no hole above it: a flat ceiling, one loop
counterbore_lip.stl    11 mm recess into a 10.4 mm hole: a 0.3 mm lip, under MIN_RING

    python3 tests/fixtures/gen_counterbore.py
"""
from pathlib import Path
import trimesh

HERE = Path(__file__).parent


def cyl(r, z0, z1):
    c = trimesh.creation.cylinder(radius=r, height=z1 - z0, sections=64)
    c.apply_translation([0, 0, (z0 + z1) / 2])
    return c


def box(x0, x1, y0, y1, z0, z1):
    b = trimesh.creation.box([x1 - x0, y1 - y0, z1 - z0])
    b.apply_translation([(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2])
    return b


def write(name, m):
    assert m.is_watertight, name
    m.export(HERE / name)


block = box(-15, 15, -15, 15, 0, 15)
write('counterbore_down.stl', trimesh.boolean.difference([block, cyl(5.5, -1, 5), cyl(2.75, 4.99, 16)], engine='manifold'))
write('counterbore_blind.stl', trimesh.boolean.difference([block, cyl(5.5, -1, 5)], engine='manifold'))
write('counterbore_lip.stl', trimesh.boolean.difference([block, cyl(5.5, -1, 5), cyl(5.2, 4.99, 16)], engine='manifold'))
# an upright post with a shelf sticking out of it, 5 mm up, holed
post = box(-15, -5, -10, 10, 0, 15)
shelf = box(-5.01, 15, -10, 10, 5, 8)
write('counterbore_shelf.stl', trimesh.boolean.difference([trimesh.boolean.union([post, shelf], engine='manifold'),
                                                          cyl(2.75, 4, 9).apply_translation([5, 0, 0])], engine='manifold'))
