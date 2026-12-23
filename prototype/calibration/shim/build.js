/**
 * Shim coupon, step 2: the shims themselves, boxes on the plate inside each pocket.
 * The engine builds no shim yet (this print decides whether it should), so they are
 * laid here, the walls' side clearance from the pocket's sides.
 *
 *   deno run -A prototype/calibration/shim/build.js    # -> out/shim-coupon.3mf + .stl
 */
import { loadCoupon, writeCoupon } from '../coupon.js';
import { PROP } from '../../../web/prop.js';

const LINE = 0.84, PITCH = 4;      // target pitch, 3.69 as fitted; two beads, across the short way the slicer bridges
const c = loadCoupon(import.meta.url), sup = [];
const box = (x0, x1, y0, y1, h) => {
  const P = [0, h].flatMap((z) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => [x + c.off.x, y + c.off.y, z]));
  for (const q of [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]]) {
    sup.push(P[q[0]], P[q[1]], P[q[2]], P[q[0]], P[q[2]], P[q[3]]);
  }
};
for (const r of c.rungs) {
  if (!r.shim) continue;
  const h = r.shim * r.layer, s = PROP.sideClear;
  const [x0, x1, y0, y1] = [r.box[0] + s, r.box[1] - s, r.box[2] + s, r.box[3] - s];
  if (r.style === 'sheet') { box(x0, x1, y0, y1, h); continue; }
  const n = Math.round((y1 - y0 - LINE) / PITCH), step = (y1 - y0 - LINE) / n;
  for (let i = 0; i <= n; i++) box(x0, x1, y0 + i * step, y0 + i * step + LINE, h);
  // the ends tie the lines into one piece to pull on
  box(x0, x0 + LINE, y0, y1, h);
  box(x1 - LINE, x1, y0, y1, h);
}
await writeCoupon(c, 'shim', 'Shim coupon', sup);
