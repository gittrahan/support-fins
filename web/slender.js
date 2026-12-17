/**
 * Is the part, as it stands, tall and thin enough to wobble on the plate? A lithophane
 * on its edge, a post (GitHub #541). Nothing overhangs on one, so the overhang readout
 * alone says it needs nothing; the page uses this to point at Sway braces (sway.js).
 */
export const SLENDER = {
  minH: 60,        // mm; a shorter part barely moves at the top
  aspect: 4,       // height over the part's narrowest plan width (a 40 x 30 x 150 post is 5)
  bearings: 36,    // plan directions tried over 180 degrees: a part turned on the plate is as thin
  samples: 4000,   // corners read to shortlist bearings, so a live rotate of a 2M-face part stays cheap
  confirm: 3,      // shortlisted bearings then measured over every corner
};

/** The part's plan width along bearing `a` in this pose, over every corner, or only
 *  those listed in `some`. `rot` is column-major, as analyze. */
export function planWidth(topo, rot, a, some = null) {
  const { pos } = topo, c = Math.cos(a), s = Math.sin(a);
  // the bearing in the part's own frame: one dot product a corner
  const dx = rot[0] * c + rot[1] * s, dy = rot[3] * c + rot[4] * s, dz = rot[6] * c + rot[7] * s;
  const n = some ? some.length : pos.length / 3;
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < n; i++) {
    const v = 3 * (some ? some[i] : i), d = pos[v] * dx + pos[v + 1] * dy + pos[v + 2] * dz;
    if (d < lo) lo = d;
    if (d > hi) hi = d;
  }
  return hi - lo;
}

/** Corners scattered over the mesh. Hashed, not every nth: a stride that lands on a
 *  regular mesh's period reads one line down a cylinder, which measures 0 wide. */
function scatter(n) {
  if (n <= SLENDER.samples) return null;
  const at = new Uint32Array(SLENDER.samples);
  for (let k = 0; k < at.length; k++) {
    let h = Math.imul(k + 1, 0x9e3779b1);
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
    at[k] = Math.floor(((h ^ (h >>> 13)) >>> 0) / 4294967296 * n);
  }
  return at;
}

export function isTallThin(topo, rot, height) {
  if (height < SLENDER.minH) return false;
  const some = scatter(topo.pos.length / 3), thin = [];
  for (let b = 0; b < SLENDER.bearings; b++) {
    const a = (Math.PI * b) / SLENDER.bearings, w = planWidth(topo, rot, a, some);
    if (height >= SLENDER.aspect * w) thin.push({ a, w });
  }
  if (!some) return thin.length > 0;
  // a sample only ever reads too narrow (it can miss a coarse base under a detailed
  // figure), so the thinnest few must hold over the whole mesh
  thin.sort((p, q) => p.w - q.w);
  return thin.slice(0, SLENDER.confirm).some(({ a }) => height >= SLENDER.aspect * planWidth(topo, rot, a));
}
