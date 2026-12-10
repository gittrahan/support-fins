/**
 * PAINT -- turn faces the user brushed over into breakaway walls.
 *
 * Draw's Paint shape works like the support paint in Orca / Bambu Studio: you brush
 * the surfaces you want held, and the tool decides how. The decision is made here, as
 * plain geometry (print space, no page): the painted down-facing faces are grouped into
 * connected patches, each patch gets parallel rows of walls laid along its long
 * axis, every row is cut to the paint it crosses, and each stretch is offered to
 * `build` (draw.js's drawnWall in the page), which refuses a stretch that would run into
 * the part. A refused stretch is halved and its halves tried again, so a wall stops
 * short of an obstacle instead of the whole row being lost.
 */
export const PAINT = {
  pitch: 8,          // mm between rows of walls across a patch
  minNz: 0.1,        // a face is held when its normal points down at least this much (nz <= -minNz)
  bedEps: 0.35,      // mm: a face this close to the plate rests on it, nothing to hold
  mergeGap: 1.0,     // mm: paint this close along a row is one stretch
  minLen: 2,         // mm: a stretch shorter than this is not built (draw.js DRAW_MIN_LEN)
  minPiece: 4,       // mm: a refused stretch is halved down to this length, no further
  maxDepth: 3,       // halvings of one stretch
  snapDeg: 12,       // a patch axis this close to X or Y is taken as X or Y
  roundRatio: 1.3,   // a patch no longer than this x its width has no axis of its own: along X
};
const EPS = 1e-9;
/** Is face `f` (print-space triangles, 9 numbers a face) one a wall can hold? */
export function holdable(tris, f, { minNz = PAINT.minNz, bedEps = PAINT.bedEps } = {}) {
  const o = f * 9;
  const ux = tris[o + 3] - tris[o], uy = tris[o + 4] - tris[o + 1], uz = tris[o + 5] - tris[o + 2];
  const vx = tris[o + 6] - tris[o], vy = tris[o + 7] - tris[o + 1], vz = tris[o + 8] - tris[o + 2];
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const len = Math.hypot(nx, ny, nz);
  if (len < EPS || nz / len > -minNz) return false;
  return Math.max(tris[o + 2], tris[o + 5], tris[o + 8]) > bedEps;
}
/** The painted faces that are holdable, grouped into patches joined across shared edges
 *  (`topo.adjA` / `adjB`: one pair per shared edge). */
function patches(tris, faces, topo, cfg) {
  const keep = [...new Set(faces)].filter((f) => holdable(tris, f, cfg));
  const at = new Map(keep.map((f, i) => [f, i]));
  const root = keep.map((_, i) => i);
  const find = (i) => { while (root[i] !== i) { root[i] = root[root[i]]; i = root[i]; } return i; };
  if (topo?.adjA) {
    for (let k = 0; k < topo.adjA.length; k++) {
      const i = at.get(topo.adjA[k]), j = at.get(topo.adjB[k]);
      if (i !== undefined && j !== undefined) root[find(i)] = find(j);
    }
  }
  const groups = new Map();
  keep.forEach((f, i) => {
    const r = find(i);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(f);
  });
  return [...groups.values()];
}
/** Unit direction [ux, uy] of a patch's long axis in plan (area weighted), snapped to X or Y when close. */
function axisOf(tris, group, cfg) {
  // second moments from each triangle's three edge midpoints, which are exact for them
  const pts = [];
  let w = 0, mx = 0, my = 0;
  for (const f of group) {
    const o = f * 9;
    const a = Math.abs((tris[o + 3] - tris[o]) * (tris[o + 7] - tris[o + 1]) - (tris[o + 4] - tris[o + 1]) * (tris[o + 6] - tris[o])) / 2;
    for (let i = 0; i < 3; i++) {
      const j = (i + 1) % 3;
      const x = (tris[o + i * 3] + tris[o + j * 3]) / 2, y = (tris[o + i * 3 + 1] + tris[o + j * 3 + 1]) / 2;
      pts.push([x, y, a / 3]);
      w += a / 3; mx += (x * a) / 3; my += (y * a) / 3;
    }
  }
  if (w < EPS) return [1, 0];
  mx /= w; my /= w;
  let sxx = 0, syy = 0, sxy = 0;
  for (const [x, y, a] of pts) {
    sxx += (x - mx) ** 2 * a; syy += (y - my) ** 2 * a; sxy += (x - mx) * (y - my) * a;
  }
  const half = Math.sqrt(((sxx - syy) / 2) ** 2 + sxy * sxy);
  const big = (sxx + syy) / 2 + half, small = (sxx + syy) / 2 - half;
  if (small < EPS || Math.sqrt(big / small) < cfg.roundRatio) return [1, 0];
  const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const snap = (cfg.snapDeg * Math.PI) / 180;
  for (const k of [0, 1, -1]) {
    if (Math.abs(ang - (k * Math.PI) / 2) < snap) return k === 0 ? [1, 0] : [0, 1];
  }
  return [Math.cos(ang), Math.sin(ang)];
}
/** Where the line v = c crosses the triangle (u, v, z per corner): [u0, z0, u1, z1], or null. */
function crossing(p, c) {
  const pts = [];
  for (let i = 0; i < 3; i++) {
    const a = p[i], b = p[(i + 1) % 3];
    if (Math.abs(a[1] - c) <= EPS) pts.push([a[0], a[2]]);
    if ((a[1] - c) * (b[1] - c) < 0) {
      const t = (c - a[1]) / (b[1] - a[1]);
      pts.push([a[0] + (b[0] - a[0]) * t, a[2] + (b[2] - a[2]) * t]);
    }
  }
  if (pts.length < 2) return null;
  let lo = pts[0], hi = pts[0];
  for (const q of pts) { if (q[0] < lo[0]) lo = q; if (q[0] > hi[0]) hi = q; }
  return hi[0] - lo[0] > EPS ? [lo[0], lo[1], hi[0], hi[1]] : null;
}
/**
 * The walls that hold `faces` (indices into `tris`, the part in print space, 9 numbers
 * a face). `build([x, y, z], [x, y, z])` says whether a wall between two surface points
 * can stand and, if it can, stands it (the caller keeps it); a stretch it refuses is
 * halved. Returns `{ lines: [{ a, b }], held, refused }`: the walls kept, the faces that
 * were holdable, and how many stretches nothing could be stood on.
 */
export function paintedLines(tris, faces, topo, build, options = {}) {
  const cfg = { ...PAINT, ...options };
  const lines = [];
  let held = 0, refused = 0;
  const offer = (a, b, depth) => {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < cfg.minLen) { refused++; return; }
    if (build(a, b)) { lines.push({ a, b }); return; }
    if (depth >= cfg.maxDepth || len < 2 * cfg.minPiece) { refused++; return; }
    const t = 0.5, g = 0.5 / len;   // a half mm of air between the halves
    const at = (s) => [a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s, a[2] + (b[2] - a[2]) * s];
    offer(a, at(t - g), depth + 1);
    offer(at(t + g), b, depth + 1);
  };
  for (const group of patches(tris, faces, topo, cfg)) {
    held += group.length;
    const [ux, uy] = axisOf(tris, group, cfg);
    const vx = -uy, vy = ux;
    const tri = group.map((f) => {
      const o = f * 9;
      return [0, 1, 2].map((i) => {
        const x = tris[o + i * 3], y = tris[o + i * 3 + 1];
        return [x * ux + y * uy, x * vx + y * vy, tris[o + i * 3 + 2]];
      });
    });
    let v0 = Infinity, v1 = -Infinity;
    for (const p of tri) for (const q of p) { if (q[1] < v0) v0 = q[1]; if (q[1] > v1) v1 = q[1]; }
    const rows = Math.max(1, Math.ceil((v1 - v0) / cfg.pitch));
    for (let r = 0; r < rows; r++) {
      const c = v0 + ((r + 0.5) * (v1 - v0)) / rows;
      const spans = tri.map((p) => crossing(p, c)).filter(Boolean).sort((p, q) => p[0] - q[0]);
      const runs = [];
      for (const s of spans) {
        const last = runs[runs.length - 1];
        if (last && s[0] <= last[2] + cfg.mergeGap) {
          if (s[2] > last[2]) { last[2] = s[2]; last[3] = s[3]; }
        } else runs.push(s.slice());
      }
      for (const [u0, z0, u1, z1] of runs) {
        offer([u0 * ux + c * vx, u0 * uy + c * vy, z0], [u1 * ux + c * vx, u1 * uy + c * vy, z1], 0);
      }
    }
  }
  return { lines, held, refused };
}
