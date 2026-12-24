#!/usr/bin/env python3
"""Shim-pull coupon: how do you get a shim out? (after shim/, printed 2026-12-23)

On shim/ the shim one empty layer under the ceiling (4-3) printed the best ceiling and was
hard to take off. Six pockets, each with a different way to get hold of the shim; the
shims themselves are laid by build.js. The back three are closed all round. The front
three are open at the front edge, as where a part's low underside reaches its outline.

    python3 prototype/calibration/shim-pull/gen.py && deno run -A prototype/calibration/shim-pull/build.js
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from coupon import bx, label, write  # noqa: E402

LAYER = 0.2                      # print at this, first layer too
PX, PY, WALL, TOP = 30.0, 20.0, 4.0, 3.0
#        label, open layers, shim layers, open at the front
RUNGS = [('PLAIN', 4, 3, False), ('STUB', 4, 3, False), ('ZIP', 4, 3, False),
         ('TAB', 4, 3, True), ('ZIPTAB', 4, 3, True), ('TAB 3-2', 3, 2, True)]
COLS = 3
W, D = COLS * PX + (COLS + 1) * WALL, 2 * PY + 2 * WALL     # no wall along the front
parts = [bx(k * (PX + WALL), k * (PX + WALL) + WALL, 0, D, 0, TOP) for k in range(COLS + 1)]
parts += [bx(0, W, PY, PY + WALL, 0, TOP), bx(0, W, D - WALL, D, 0, TOP)]
rungs = []
for i, (name, n, shim, front) in enumerate(RUNGS):
    x = WALL + (i % COLS) * (PX + WALL)
    y = 0.0 if front else PY + WALL
    # (0.5 into the walls: one solid; flush with the front edge where it is open)
    parts.append(bx(x - 0.5, x + PX + 0.5, y if front else y - 0.5, y + PY + 0.5, round(n * LAYER, 3), TOP))
    parts += label(name, x + PX / 2, y + PY / 2, TOP, size=5.0)
    rungs.append({'id': i + 1, 'label': name, 'open': n, 'shim': shim, 'front': front, 'layer': LAYER,
                  'box': [x, x + PX, y, y + PY]})
m = write(__file__, parts, rungs)
print(f'shim-pull coupon {m.extents.round(1)} mm')
for r in rungs:
    print(f"  {r['id']}: {r['label']:8} {r['open']} open layers, shim {r['shim']}{', open at the front' if r['front'] else ''}")
