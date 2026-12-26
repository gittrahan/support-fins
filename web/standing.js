/**
 * STANDING -- does a hand-drawn wall already hold this spot? (Paint, ui/walls.js)
 *
 * A stretch painted beside a wall that stands is left out: a second wall there holds
 * nothing new and would fuse with it. But only a wall under the SAME overhang holds the
 * spot. Two ledges whose corners nearly touch (GitHub #526) are 2 mm apart in plan, and a
 * wall at one corner holds nothing of the other, so there the caller asks only that the
 * two walls keep clear of each other.
 */
import { surfaceHitsAt } from './prop.js';
import { PAINT } from './paintwalls.js';
import { boxGrid } from './fins/fill.js';
export const LEDGE = {
  step: 0.1,      // mm between looks at the underside on the way from one spot to the other
  sameZ: 0.75,    // mm it may rise or fall across one step (as NUDGE.sameZ): a jump is another surface
};
/** The height of the underside at (x, y) nearest `z`, or null over none. Points along a stretch
 *  are on the straight line between its ends: under a curve, millimetres off the surface. */
function undersideAt(tris, x, y, z) {
  let best = null;
  for (const [h, nz] of surfaceHitsAt(tris, x, y)) {
    if (nz < 0 && (best === null || Math.abs(h - z) < Math.abs(best - z))) best = h;
  }
  return best;
}
/** Does one underside run straight from over `p` to over `q` ([x, y, z], print space), with no gap or jump? */
export function sameLedge(tris, p, q) {
  const n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / LEDGE.step));
  let z = undersideAt(tris, ...p);
  if (z === null) return false;
  for (let i = 1; i <= n; i++) {
    const h = undersideAt(tris, p[0] + ((q[0] - p[0]) * i) / n, p[1] + ((q[1] - p[1]) * i) / n, z);
    if (h === null || Math.abs(h - z) > LEDGE.sameZ) return false;
    z = h;
  }
  const end = undersideAt(tris, ...q);   // q's own: a ledge above this one is another
  return end !== null && Math.abs(end - z) <= LEDGE.sameZ;
}
/**
 * `tops`: the contact line of each standing wall ([x, y, z] points, print space). Returns
 * null when there are none, else `held(x, y, z)`, is a wall within PAINT.clearance in plan
 * and PAINT.clearZ in height under the same overhang as the point; and `beside(a, b)`, does
 * the line a-b come that close to any wall, under whatever overhang.
 */
export function standingWalls(tops, tris) {
  const cell = PAINT.clearance, grid = new Map();
  const key = (i, j) => i * 73856093 ^ j * 19349663;
  for (const top of tops) {
    for (let i = 0; i < top.length; i++) {
      const a = top[i], b = top[Math.min(i + 1, top.length - 1)];
      const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / (cell / 2)));
      for (let k = 0; k < n; k++) {
        const p = [0, 1, 2].map((c) => a[c] + ((b[c] - a[c]) * k) / n);
        const at = key(Math.floor(p[0] / cell), Math.floor(p[1] / cell));
        if (!grid.has(at)) grid.set(at, []);
        grid.get(at).push(p);
      }
    }
  }
  if (!grid.size) return null;
  const around = (x, y, chord) => {
    const z = undersideAt(tris, x, y, chord) ?? chord;
    const ci = Math.floor(x / cell), cj = Math.floor(y / cell), out = [];
    for (let i = ci - 1; i <= ci + 1; i++) {
      for (let j = cj - 1; j <= cj + 1; j++) {
        for (const p of grid.get(key(i, j)) ?? []) {
          const d = (p[0] - x) ** 2 + (p[1] - y) ** 2;
          if (d <= cell * cell && Math.abs(p[2] - z) <= PAINT.clearZ) out.push([d, p]);
        }
      }
    }
    return out;
  };
  return {
    beside: (a, b) => {
      const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / PAINT.sample));
      return Array.from({ length: n + 1 }, (_, i) => i / n).some((t) =>
        around(...[0, 1, 2].map((c) => a[c] + (b[c] - a[c]) * t)).length > 0);
    },
    held: (x, y, z) => around(x, y, z).sort((a, b) => a[0] - b[0]).some(([, p]) => sameLedge(tris, [x, y, z], p)),
  };
}
/** Do two walls' triangles keep `gap` mm of air between them? */
export function wallsClear(a, b, gap) {
  const g = boxGrid();
  g.add(b);
  return !g.hits(a, gap);
}
