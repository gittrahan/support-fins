#!/usr/bin/env python3
"""Round coupon: one panel per hole, from above and from the front, so each letter's
supports can be seen without the block in the way. Reads build.js's out/.

    python3 prototype/calibration/round/panels.py     # -> out/round-holes.png
"""
import json
from pathlib import Path

import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt  # noqa: E402
import trimesh  # noqa: E402
from matplotlib.collections import PolyCollection  # noqa: E402
from matplotlib.patches import Circle, Rectangle  # noqa: E402

OUT = Path(__file__).resolve().parent / 'out'
part = trimesh.load(OUT / 'coupon_part.stl')
fins = trimesh.load(OUT / 'round-fins.stl')
fins.apply_translation(part.bounds[0] - trimesh.load(OUT / 'round-coupon.stl').bounds[0])  # seated -> gen.py frame
rungs = json.load(open(OUT / 'rungs.json'))
pieces = fins.split(only_watertight=False)
grey, orange = (.9, .9, .93), (.98, .55, .1)
fig, axs = plt.subplots(2, len(rungs), figsize=(2.3 * len(rungs), 5), dpi=110)
for i, r in enumerate(rungs):
    d, xc, yc = r['diameter'], r['xc'], r['yc']
    R = d / 2 + 2
    reach = d / 2 if r['row'] == 'D' else r['y1'] - r['y0']
    mine = [p for p in pieces if abs(p.centroid[0] - xc) < d / 2 and abs(p.centroid[1] - yc) < reach]
    a, b = axs[0, i], axs[1, i]
    if r['row'] == 'B':
        a.add_patch(Rectangle((xc - d / 2, r['y0']), d, r['y1'] - r['y0'], fc=grey, ec='k', lw=.5))
        a.set_xlim(xc - R, xc + R); a.set_ylim(r['y0'] - 2, r['y1'] + 2)
        b.add_patch(Circle((xc, r['floor'] + d / 2), d / 2, fc=grey, ec='k', lw=.5))
        b.set_xlim(xc - R, xc + R); b.set_ylim(0, r['crown'] + 2)
    else:
        a.add_patch(Circle((xc, yc), d / 2, fc=grey, ec='k', lw=.5))
        a.set_xlim(xc - R, xc + R); a.set_ylim(yc - R, yc + R)
        b.add_patch(Rectangle((xc - d / 2, 0), d, r['ceiling'], fc=grey, ec='k', lw=.5))
        b.set_xlim(xc - R, xc + R); b.set_ylim(0, r['ceiling'] + 3)
    for p in mine:
        a.add_collection(PolyCollection(p.triangles[:, :, (0, 1)], fc=orange, ec='none'))
        b.add_collection(PolyCollection(p.triangles[:, :, (0, 2)], fc=orange, ec='none', alpha=.6))
    for ax in (a, b):
        ax.set_aspect('equal'); ax.set_xticks([]); ax.set_yticks([])
    a.set_title(f"{r['row']} {r['set']} {d} mm", fontsize=9)
axs[0, 0].set_ylabel('from above'); axs[1, 0].set_ylabel('from the front')
fig.tight_layout()
fig.savefig(OUT / 'round-holes.png')
print(f'wrote {OUT / "round-holes.png"}')
