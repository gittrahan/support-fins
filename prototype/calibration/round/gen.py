#!/usr/bin/env python3
"""Round coupon (#504): what should Auto stand in a round hole?

Since Traced fins became Auto's default (#512), a sideways bore gets a wall that
bows into an arc seen from above, not the one straight wall along the bore that
the bore coupon proved (2026-10-07), and a wide round ceiling opening downward
gets a scatter of short walls. This coupon prints both against the alternatives.

ONE solid piece, two blocks side by side:
  B (left, bores along y, open both ends): 10 / 20 / 30 mm, each twice --
     T  Auto today (Traced fins on): the bowed wall, or walls across the bore
     S  one straight wall along the bore's axis (the build bore/ proved)
     Pull each out an open end. Every bore's floor is 3 mm over the plate.
  D (right, round holes opening downward, 6 mm deep, flat ceiling 6 mm up):
     6 / 12 / 20 mm across, each three times --
     0  no supports: the slicer bridges the ceiling
     S  Auto with Traced fins off
     T  Auto today
Labels raised on top: a bore's size at the front, its letter at the back; a
downward hole's letter and size together over it ("S12").
build.js builds each hole's supports as its letter says.

    python3 prototype/calibration/round/gen.py && deno run -A prototype/calibration/round/build.js

Print at 0.2 mm layers, 0.2 mm first layer, slicer supports OFF.
"""
import sys
from pathlib import Path

import trimesh

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from coupon import bx, label, write  # noqa: E402

FLOOR, ROOF, RIB, DEPTH = 3.0, 3.0, 4.0, 20.0     # bores: under / over each, between, length (y)
D_CEIL, D_TOP = 6.0, 9.0                           # downward holes: ceiling height, block height
B_SIZES, B_SETS = [10, 20, 30], ['T', 'S']
D_SIZES, D_SETS = [20, 12, 6], ['0', 'S', 'T']     # rows back to front, columns left to right
D_PITCH = 20.0 + RIB                               # column pitch (x): the widest hole + a rib


def cyl(r, h, sections=96):
    return trimesh.creation.cylinder(radius=r, height=h, sections=sections)


parts, rungs = [], []
# --- B: sideways bores along y, each pillar as tall as its bore needs, ribs shared ---
x = 0.0
for d in B_SIZES:
    for s in B_SETS:
        x0, x1 = x, x + RIB + d + RIB
        xc, zc, top = x0 + RIB + d / 2, FLOOR + d / 2, FLOOR + d + ROOF
        hole = cyl(d / 2, DEPTH + 2)
        hole.apply_transform(trimesh.transformations.rotation_matrix(1.5707963, [1, 0, 0]))
        hole.apply_translation([xc, DEPTH / 2, zc])
        parts.append(bx(x0, x1, 0, DEPTH, 0, top).difference(hole, engine='manifold'))
        parts += label(f'{d}', xc, 4.0, top, size=5.0)
        parts += label(s, xc, DEPTH - 4.0, top, size=5.0)
        rungs.append({'id': len(rungs) + 1, 'row': 'B', 'set': s, 'diameter': d, 'xc': xc, 'yc': DEPTH / 2,
                      'crown': FLOOR + d, 'floor': FLOOR, 'y0': 0.0, 'y1': DEPTH,
                      'box': [xc - d / 2, xc + d / 2, -30, DEPTH + 30]})
        x = x1 - RIB                                   # the next pillar shares this rib
B_END = x + RIB
# --- D: round holes opening downward, 3 x 3, butted onto the B block's end (x) ---
centres_y, y = [], DEPTH - RIB
for d in D_SIZES:                                      # back (high y) to front
    centres_y.append(y - d / 2)
    y -= d + RIB
d_block = bx(B_END - 0.01, B_END + RIB + len(D_SETS) * D_PITCH, y, DEPTH, 0, D_TOP)
for j, s in enumerate(D_SETS):
    xc = B_END + RIB + D_PITCH * j + (D_PITCH - RIB) / 2
    for d, yc in zip(D_SIZES, centres_y):
        h = cyl(d / 2, D_CEIL + 1)
        h.apply_translation([xc, yc, (D_CEIL - 1) / 2])
        d_block = d_block.difference(h, engine='manifold')
        parts += label(f'{s}{d}', xc, yc, D_TOP, size=5.0)
        rungs.append({'id': len(rungs) + 1, 'row': 'D', 'set': s, 'diameter': d, 'xc': xc, 'yc': yc, 'ceiling': D_CEIL,
                      'box': [xc - d / 2, xc + d / 2, yc - d / 2, yc + d / 2]})
parts.insert(0, d_block)
m = write(__file__, parts, rungs)
print(f'round coupon {m.extents.round(1)} mm, {m.volume / 1000:.0f} cm3')
for r in rungs: print(f"  {r['id']:2d}: {r['row']} {r['set']} {r['diameter']} mm  at ({r['xc']:.1f}, {r['yc']:.1f})")
