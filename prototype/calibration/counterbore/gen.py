#!/usr/bin/env python3
"""Counterbore coupon (#504): which way prints a downward counterbore's ceiling
flat with no supports -- the stepped bridging trick, or a punch-out membrane?

ONE solid piece: a block on the plate with six counterbores opening downward, two
rows of three:
  row M3 (front): 6.5 mm recess, 3.4 mm hole -- the narrow ring
  row M5 (back):  9.0 mm recess, 5.5 mm hole
Each recess is 5.0 mm deep, so its ceiling is a level ring 5.0 mm over the plate
(a whole number of 0.2 mm layers). Columns, raised label on top:
  0  as modelled (control: the ring overhangs and sags, as today)
  S  stepped bridging: the first layer above the ceiling is a slot as wide as the
     screw hole running across the recess (the plastic either side prints as two
     bridges, wall to wall, along x); the next layer is a square hole, bridged
     across the slot onto them (along y); the round hole starts on top. Nothing
     to remove: 0.4 mm of the ring is cut away, the head seats on the bridges.
  P  punch-out: one 0.2 mm layer across the screw hole at the ceiling, fused into
     the part, cut out after printing (Maker's Muse "sacrificial bridging")
No supports anywhere.

    python3 prototype/calibration/counterbore/gen.py   # -> print/counterbore-coupon.stl

Print at 0.2 mm layers, 0.2 mm first layer, supports OFF.
"""
import sys
from pathlib import Path

import trimesh

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from coupon import bx, label, write  # noqa: E402

LAYER, CEIL, TOP = 0.2, 5.0, 12.0
ROWS = [('M3', 6.5, 3.4, -9.0), ('M5', 9.0, 5.5, 9.0)]  # name, recess d, hole d, y
COLS = [('0', 0.0), ('S', 20.0), ('P', 40.0)]           # treatment, x
X0, X1, Y0, Y1 = -14.0, 54.0, -19.0, 19.0


def cyl(r, z0, z1, x, y, sections=96):
    c = trimesh.creation.cylinder(radius=r, height=z1 - z0, sections=sections)
    c.apply_translation([x, y, (z0 + z1) / 2])
    return c


block = bx(X0, X1, Y0, Y1, 0, TOP)
for _, rd, hd, y in ROWS:
    for kind, x in COLS:
        block = block.difference(cyl(rd / 2, -1, CEIL, x, y), engine='manifold')
        start = CEIL + 2 * LAYER if kind == 'S' else CEIL
        block = block.difference(cyl(hd / 2, start - 0.01, TOP + 1, x, y), engine='manifold')
        if kind == 'S':  # layer 1: slot across the recess (inside its circle); layer 2: square
            slot = bx(x - rd / 2, x + rd / 2, y - hd / 2, y + hd / 2, CEIL - 0.01, CEIL + LAYER)
            slot = slot.intersection(cyl(rd / 2, CEIL - 0.02, CEIL + LAYER + 0.01, x, y), engine='manifold')
            square = bx(x - hd / 2, x + hd / 2, y - hd / 2, y + hd / 2, CEIL + LAYER - 0.01, CEIL + 2 * LAYER)
            block = block.difference(slot, engine='manifold').difference(square, engine='manifold')
parts = [block]
rungs = []
for name, rd, hd, y in ROWS:
    parts += label(name, X0 + 6.0, y, TOP, size=5.0)
    for kind, x in COLS:
        if kind == 'P':  # the membrane: overlaps the hole wall by 0.3 mm so the union fuses it
            parts.append(cyl(hd / 2 + 0.3, CEIL, CEIL + LAYER, x, y))
        rungs.append({'row': name, 'recess': rd, 'hole': hd, 'kind': kind, 'x': x, 'y': y})
for kind, x in COLS:
    parts += label(kind, x, Y0 + 3.5, TOP, size=5.0)
m = write(__file__, parts, rungs)
(HERE / 'print').mkdir(exist_ok=True)
m.export(HERE / 'print' / 'counterbore-coupon.stl')
print(f'counterbore coupon {m.extents.round(1)} mm')
