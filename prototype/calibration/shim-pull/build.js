/**
 * Shim-pull coupon, step 2: the shims, as overlapping boxes on the plate. The engine builds
 * no shim yet: this print picks how one is taken hold of.
 *   STUB    the sheet's end is a narrow stub with room either side for plier jaws
 *   ZIP     the sheet is one long zig-zag ribbon with that stub at its free end: it peels
 *           off a strip at a time instead of all at once
 *   TAB     the sheet runs out past the part's edge into a thick tab for fingers
 *   ZIPTAB  the ribbon, ending in the tab
 *
 *   deno run -A prototype/calibration/shim-pull/build.js    # -> out/shim-pull-coupon.3mf + .stl
 */
import { loadCoupon, writeCoupon } from '../coupon.js';
import { PROP } from '../../../web/prop.js';

const STUB = { w: 3, len: 6, clear: 3.2, end: 2 };        // mm; clear: each side, for a jaw; end: off the pocket's wall
const TAB = { w: 12, len: 12, h: 2, off: 1 };             // off: from the part's edge to where it gets thick
const SLOT = 0.8;                                         // between the ribbon's strips
const c = loadCoupon(import.meta.url), sup = [];
const box = (x0, x1, y0, y1, h) => {
  const P = [0, h].flatMap((z) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => [x + c.off.x, y + c.off.y, z]));
  for (const q of [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]]) {
    sup.push(P[q[0]], P[q[1]], P[q[2]], P[q[0]], P[q[2]], P[q[3]]);
  }
};
/** The stub off the left end of a strip whose middle is y, and the strip from there on. */
const stubbed = (x0, x1, y0, y1, y, h) => {
  const s = x0 + STUB.end;
  box(s, s + STUB.len + 1, y - STUB.w / 2, y + STUB.w / 2, h);
  box(s + STUB.len, x1, y0, y1, h);
};
const tab = (x, edge, w, h) => {
  box(x - w / 2, x + w / 2, edge - TAB.off - 1, edge + 1, h);                 // on out from under the part, w wide
  box(x - TAB.w / 2, x + TAB.w / 2, edge - TAB.len, edge - TAB.off, TAB.h);   // to the tab, clear of it
};
for (const r of c.rungs) {
  const h = r.shim * r.layer, s = PROP.sideClear;
  const [x0, x1, y0, y1] = [r.box[0] + s, r.box[1] - s, r.box[2] + (r.front ? 0 : s), r.box[3] - s];
  const mid = (y0 + y1) / 2;
  if (r.label === 'PLAIN') box(x0, x1, y0, y1, h);
  else if (r.label === 'STUB') {
    stubbed(x0, x1, y0, y1, mid, h);
    // the sheet comes back in beside the jaws' room
    const j = STUB.w / 2 + STUB.clear;
    box(x0, x0 + STUB.end + STUB.len + 1, mid + j, y1, h);
    box(x0, x0 + STUB.end + STUB.len + 1, y0, mid - j, h);
  } else if (r.label === 'ZIP') {
    // strips along the pocket: the slicer bridges the ceiling the short way, across them
    const first = STUB.w + 2 * STUB.clear, rest = (y1 - y0 - first - 2 * SLOT) / 2;
    const a = y0 + first, b = a + SLOT, d = b + rest, e = d + SLOT;
    stubbed(x0, x1, y0, a, (y0 + a) / 2, h);
    box(x0, x1, b, d, h);
    box(x0, x1, e, y1, h);
    box(x1 - rest, x1, a - 0.5, b + 0.5, h);    // the turns
    box(x0, x0 + rest, d - 0.5, e + 0.5, h);
  } else if (r.label === 'ZIPTAB') {
    // open at the front, the ceiling is held at both sides: it bridges along x, across these
    const n = 5, w = (x1 - x0 - (n - 1) * SLOT) / n, at = (k) => x0 + k * (w + SLOT);
    for (let k = 0; k < n; k++) box(at(k), at(k) + w, y0, y1, h);
    for (let k = 0; k + 1 < n; k++) {
      const [ya, yb] = k % 2 ? [y0, y0 + w] : [y1 - w, y1];
      box(at(k) + w - 0.5, at(k + 1) + 0.5, ya, yb, h);
    }
    tab(at(0) + w / 2, r.box[2], w, h);
  } else {
    box(x0, x1, y0, y1, h);
    tab((x0 + x1) / 2, r.box[2], TAB.w, h);
  }
}
await writeCoupon(c, 'shim-pull', 'Shim-pull coupon', sup);
