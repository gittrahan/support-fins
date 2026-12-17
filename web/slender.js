/**
 * Is the part, as it stands, tall and thin enough to wobble on the plate? A lithophane
 * on its edge, a post (GitHub #541). Nothing overhangs on one, so the overhang readout
 * alone says it needs nothing; the page uses this to point at Sway braces (sway.js).
 */
export const SLENDER = {
  minH: 60,        // mm; a shorter part barely moves at the top
  aspect: 4,       // height over the part's narrowest plan width (a 40 x 30 x 150 post is 5)
  bearings: 36,    // plan directions tried over 180 degrees: a part turned on the plate is as thin
  samples: 4000,   // corners read: the width of a 2M-face part, cheap enough for a live rotate
};

/** The part's narrowest width in plan, in this pose (`rot` column-major, as analyze). */
export function narrowestPlanWidth(topo, rot) {
  const { pos } = topo, n = pos.length / 3, step = Math.max(1, Math.floor(n / SLENDER.samples));
  const xs = [], ys = [];
  for (let v = 0; v < n; v += step) {
    const x = pos[3 * v], y = pos[3 * v + 1], z = pos[3 * v + 2];
    xs.push(rot[0] * x + rot[3] * y + rot[6] * z);
    ys.push(rot[1] * x + rot[4] * y + rot[7] * z);
  }
  let best = Infinity;
  for (let b = 0; b < SLENDER.bearings; b++) {
    const a = (Math.PI * b) / SLENDER.bearings, c = Math.cos(a), s = Math.sin(a);
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < xs.length; i++) {
      const d = xs[i] * c + ys[i] * s;
      if (d < lo) lo = d;
      if (d > hi) hi = d;
    }
    if (hi - lo < best) best = hi - lo;
  }
  return best;
}

export function isTallThin(topo, rot, height) {
  return height >= SLENDER.minH && height >= SLENDER.aspect * narrowestPlanWidth(topo, rot);
}
