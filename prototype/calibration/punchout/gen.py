#!/usr/bin/env python3
"""Punch-out coupon (#504): does a one-layer membrane across a screw hole let a
downward counterbore's ceiling print flat, and does it punch out clean?

ONE solid piece: a block on the plate with six counterbores opening downward, two
rows of three:
  row M3 (front): 6.5 mm recess, 3.4 mm hole -- the narrow ring
  row M5 (back):  9.0 mm recess, 5.5 mm hole
Each recess is 5.0 mm deep, so its ceiling is a level ring 5.0 mm over the plate
(a whole number of 0.2 mm layers). The columns differ only in the membrane, a
disc across the screw hole at the ceiling, fused into the part, raised label on top:
  0  no membrane (control: the ring bridges/sags as today)
  1  one layer (0.2 mm), what the site would add
  2  two layers (0.4 mm), in case one layer tears while printing
No supports anywhere: the membrane is the whole point.

    python3 prototype/calibration/punchout/gen.py   # -> print/punchout-coupon.stl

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
COLS = [(0, 0.0), (1, 20.0), (2, 40.0)]                 # membrane layers, x
X0, X1, Y0, Y1 = -14.0, 54.0, -19.0, 19.0


def cyl(r, z0, z1, x, y, sections=96):
    c = trimesh.creation.cylinder(radius=r, height=z1 - z0, sections=sections)
    c.apply_translation([x, y, (z0 + z1) / 2])
    return c


block = bx(X0, X1, Y0, Y1, 0, TOP)
for _, rd, hd, y in ROWS:
    for _, x in COLS:
        block = block.difference(cyl(rd / 2, -1, CEIL, x, y), engine='manifold')
        block = block.difference(cyl(hd / 2, CEIL - 0.01, TOP + 1, x, y), engine='manifold')
parts = [block]
rungs = []
for name, rd, hd, y in ROWS:
    parts += label(name, X0 + 6.0, y, TOP, size=5.0)
    for n, x in COLS:
        if n:  # the membrane: overlaps the hole wall by 0.3 mm so the union fuses it
            parts.append(cyl(hd / 2 + 0.3, CEIL, CEIL + n * LAYER, x, y))
        rungs.append({'row': name, 'recess': rd, 'hole': hd, 'layers': n, 'x': x, 'y': y})
for n, x in COLS:
    parts += label(str(n), x, Y0 + 3.5, TOP, size=5.0)
m = write(__file__, parts, rungs)
(HERE / 'print').mkdir(exist_ok=True)
m.export(HERE / 'print' / 'punchout-coupon.stl')
print(f'punchout coupon {m.extents.round(1)} mm')
