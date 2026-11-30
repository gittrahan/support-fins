/**
 * Does a built wall body run inside the part? Station checks look at the stations
 * alone, but where an underside steps (top 6.8 -> 31.8 over one 1 mm gap) the body's
 * slanted edge runs between them, through the part: 1.7 mm deep on a tilted front panel.
 *
 * Crossing the part's skin isn't enough to count. Most walls that cross it do so by a
 * sliver (a knuckle at X30: 553 of the 558 lines an any-contact test caught were under
 * CUT_DEPTH), and treating those as cuts cost 11% more bare overhang for nothing
 * measured. CUT_DEPTH is one layer at the usual 0.2 mm and half a 0.4 line: under it the
 * slicer's own line width swallows the overlap. Shallower contact is left to prints.
 */
import { insidePart, nearestPart, solidClearance } from '../inside.js';

export const CUT_DEPTH = 0.2;
const SAMPLE = 0.4;       // mm between sample points on a wall face, well under a station
const TOUCH = 1e-6;       // mm: a body this close to the skin crosses it
const NEAR = 3;           // mm around each touch that gets sampled

/**
 * The first point of `built` (print-space triangle soup, three vertices each) at least
 * CUT_DEPTH inside the part, as [x, y, z], or null. Exact pierce test first, so a body
 * that never crosses the skin costs one solidClearance and no sampling.
 *
 * A body that does cross is sampled only where a cut can plausibly be: within NEAR of
 * the touch that test found, and any triangle with a corner or its centre inside the
 * part. A traced wall runs past its sheet's end into the skin, so most bodies touch,
 * and sampling all of each (2.7M parity casts on a lamp shade, none a cut) was most of
 * the build. What it gives up: a triangle far from that touch that dips deep into the
 * part between corners and centre that are all outside. None of the sweep's cases has one.
 */
export function bodyCut(topo, rot, offset, built) {
  // Only "does the body touch the skin" is asked (within TOUCH), so the search reaches
  // just past that: a pair of triangles farther apart can't be the one that touches,
  // and the distance work on every pair within a wider reach (a wall's top stands a
  // gap under the surface all along it) is skipped. The same answer as any wider reach.
  const hit = solidClearance(topo, rot, offset, built, 10 * TOUCH, true);
  if (!hit || hit.d > TOUCH) return null;
  // Sample near the touch: every triangle within NEAR of it. Elsewhere a triangle is
  // sampled only when its centre or a corner is inside the part -- four casts, where
  // sampling one takes dozens, and most of a wall is clear of the part.
  const nTri = Math.floor(built.length / 3), sample = new Uint8Array(nTri);
  const inside = (p) => insidePart(topo, rot, offset, p[0], p[1], p[2]);
  for (let t = 0; t < nTri; t++) {
    const A = built[3 * t], B = built[3 * t + 1], C = built[3 * t + 2];
    sample[t] = boxGap(A, B, C, hit) <= NEAR || inside(A) || inside(B) || inside(C)
      || inside([(A[0] + B[0] + C[0]) / 3, (A[1] + B[1] + C[1]) / 3, (A[2] + B[2] + C[2]) / 3]) ? 1 : 0;
  }
  const deep = (x, y, z) => insidePart(topo, rot, offset, x, y, z)
    && !nearestPart(topo, rot, offset, x, y, z, CUT_DEPTH);
  for (let i = 0; i + 2 < built.length; i += 3) {
    // from the corner between the shortest edge and the longest, so a sliver of a
    // triangle gets samples for its size, not the square of its length
    if (!sample[i / 3]) continue;
    const c = [built[i], built[i + 1], built[i + 2]];
    const e = [dist(c[0], c[1]), dist(c[1], c[2]), dist(c[2], c[0])];
    const s = e.indexOf(Math.min(...e));
    const l = e[(s + 1) % 3] >= e[(s + 2) % 3] ? (s + 1) % 3 : (s + 2) % 3;
    const at = l === (s + 1) % 3 ? (s + 1) % 3 : s;   // the corner both edges share
    const A = c[at], B = c[(at + 1) % 3], C = c[(at + 2) % 3];
    const nB = Math.max(1, Math.ceil(dist(A, B) / SAMPLE)), nC = Math.max(1, Math.ceil(dist(A, C) / SAMPLE));
    for (let u = 0; u <= nB; u++) {
      for (let v = 0; v <= nC; v++) {
        const a = u / nB, b = v / nC;
        if (a + b > 1) break;
        const g = 1 - a - b;
        const x = g * A[0] + a * B[0] + b * C[0], y = g * A[1] + a * B[1] + b * C[1],
              z = g * A[2] + a * B[2] + b * C[2];
        if (deep(x, y, z)) return [x, y, z];
      }
    }
  }
  return null;
}

// how far point p ({x, y, z}) lies outside the box of triangle A B C
const boxGap = (A, B, C, p) => {
  let s = 0;
  for (let k = 0; k < 3; k++) {
    const lo = Math.min(A[k], B[k], C[k]), hi = Math.max(A[k], B[k], C[k]);
    const v = k === 0 ? p.x : k === 1 ? p.y : p.z;
    const d = v < lo ? lo - v : v > hi ? v - hi : 0;
    s += d * d;
  }
  return Math.sqrt(s);
};
const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
