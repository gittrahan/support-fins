#!/usr/bin/env python3
"""Shim coupon: does a thin loose sheet on the plate hold a ceiling just above it, and come out?

An underside less than about 0.8 mm over the plate gets nothing today: a wall needs
more room than that, and the engine counts a face under 0.6 mm as held by the plate
(PLATE_Z, web/fins/coverage.js). A slicer sees whole layers: at 0.2 mm layers a ceiling
0.51 mm up is three empty layers, then bridging over nothing. A shim would lie on the
plate under it with one or two empty layers between them.

So every number here is a count of layers. ONE solid slab, eight closed pockets in its
underside (closed all round, as on the part this comes from: the shim has to be pried
out, not slid out). Each pocket's label is raised on top: open layers - shim layers,
L = the shim is lines instead of a full sheet.

    python3 prototype/calibration/shim/gen.py && deno run -A prototype/calibration/shim/build.js
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from coupon import bx, label, write  # noqa: E402

LAYER = 0.2                      # print at this, first layer too
PX, PY, WALL, TOP = 30.0, 20.0, 4.0, 3.0
#        open layers, shim layers, style
RUNGS = [(3, 0, 'none'), (3, 2, 'sheet'), (3, 1, 'sheet'), (3, 2, 'lines'),
         (2, 0, 'none'), (2, 1, 'sheet'), (4, 3, 'sheet'), (4, 2, 'sheet')]
COLS = 4

rows = -(-len(RUNGS) // COLS)
W, D = COLS * PX + (COLS + 1) * WALL, rows * PY + (rows + 1) * WALL
xs = [(0, WALL)] + [(WALL + PX + k * (PX + WALL), 2 * WALL + PX + k * (PX + WALL)) for k in range(COLS)]
ys = [(0, WALL)] + [(WALL + PY + k * (PY + WALL), 2 * WALL + PY + k * (PY + WALL)) for k in range(rows)]
parts = [bx(a, b, 0, D, 0, TOP) for a, b in xs] + [bx(0, W, a, b, 0, TOP) for a, b in ys]
rungs = []
for i, (n, shim, style) in enumerate(RUNGS):
    x = WALL + (i % COLS) * (PX + WALL)
    y = WALL + (rows - 1 - i // COLS) * (PY + WALL)      # rung 1 top left, reading order
    text = f'{n}-{shim}' + (' L' if style == 'lines' else '')
    # (0.5 into the walls: one solid)
    parts.append(bx(x - 0.5, x + PX + 0.5, y - 0.5, y + PY + 0.5, round(n * LAYER, 3), TOP))
    parts += label(text, x + PX / 2, y + PY / 2, TOP, size=6.0)
    rungs.append({'id': i + 1, 'label': text, 'open': n, 'shim': shim, 'style': style, 'layer': LAYER,
                  'box': [x, x + PX, y, y + PY]})
m = write(__file__, parts, rungs)
print(f'shim coupon {m.extents.round(1)} mm')
for r in rungs:
    print(f"  {r['id']}: {r['label']:6} {r['open']} open layers, shim {r['shim']} ({r['style']})")
