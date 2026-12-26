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
  clearance: 3,      // mm in plan: a stretch this close to a wall already standing under the same overhang is left out
  clearZ: 4,         // mm: ...when also within this much of its height
  sample: 1,         // mm between the points a stretch is checked against standing walls at
};
const EPS = 1e-9;
const SLACK = 1e-6;   // mm: the smallest brush's dab is just minLen long, and rounding must not lose it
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
/** The part of the span [u0, z0, u1, z1] (on the row v = c) that lies within `r` of a dab, as spans. */
function clipToBrush([u0, z0, u1, z1], c, ux, uy, vx, vy, dabs, r) {
  const px = u0 * ux + c * vx, py = u0 * uy + c * vy;
  const ex = (u1 - u0) * ux, ey = (u1 - u0) * uy, ez = z1 - z0;
  const a = ex * ex + ey * ey + ez * ez;
  if (a < EPS) return [];
  const cuts = [];
  for (const d of dabs) {
    const dx = px - d[0], dy = py - d[1], dz = z0 - d[2];
    const b = 2 * (dx * ex + dy * ey + dz * ez), k = dx * dx + dy * dy + dz * dz - r * r;
    const disc = b * b - 4 * a * k;
    if (disc < 0) continue;
    const root = Math.sqrt(disc);
    const t0 = Math.max(0, (-b - root) / (2 * a)), t1 = Math.min(1, (-b + root) / (2 * a));
    if (t1 - t0 > 1e-9) cuts.push([t0, t1]);
  }
  cuts.sort((p, q) => p[0] - q[0]);
  const out = [];
  for (const [t0, t1] of cuts) {
    const last = out[out.length - 1];
    if (last && t0 <= last[1]) last[1] = Math.max(last[1], t1);
    else out.push([t0, t1]);
  }
  return out.map(([t0, t1]) => [u0 + (u1 - u0) * t0, z0 + ez * t0, u0 + (u1 - u0) * t1, z0 + ez * t1]);
}
/** A stretch a small brush left at or under the shortest wall is widened to it about its middle,
 *  as far as the painted faces' own row (`whole`) runs on. Only one the brush went down on
 *  (`us`, the dabs along the row): a sliver its rim caught stays too short. In place; true when it was. */
function grow(run, whole, us, { minLen }) {
  if (run[2] - run[0] >= minLen + SLACK || !us.some((u) => u >= run[0] - 0.05 && u <= run[2] + 0.05)) return false;
  let lo = run[0], hi = run[2];
  for (let again = true; again;) {   // the faces that run on from it, edge to edge
    again = false;
    for (const s of whole) {
      if (s[0] > hi + 1e-6 || s[2] < lo - 1e-6) continue;
      if (s[0] < lo - 1e-9) { lo = s[0]; again = true; }
      if (s[2] > hi + 1e-9) { hi = s[2]; again = true; }
    }
  }
  const want = minLen + 0.05;
  if (hi - lo < minLen) return false;
  const a = Math.max(lo, Math.min((run[0] + run[2] - want) / 2, hi - want)), b = Math.min(hi, a + want);
  const z = (u) => {
    const s = whole.find((q) => u >= q[0] - 1e-6 && u <= q[2] + 1e-6);
    return s[1] + ((s[3] - s[1]) * (u - s[0])) / (s[2] - s[0]);
  };
  run.splice(0, 4, a, z(a), b, z(b));
  return true;
}
/**
 * The walls that hold `faces` (indices into `tris`, the part in print space, 9 numbers
 * a face). `build([x, y, z], [x, y, z])` says whether a wall between two surface points
 * can stand and, if it can, stands it (the caller keeps it); a stretch it refuses is
 * halved. Returns `{ lines: [{ a, b }], held, refused }`: the walls kept, the faces that
 * were holdable, how many stretches nothing could be stood on (`refused`), and how many
 * were left out because a wall already stands there (`covered`).
 *
 * `options.dabs` ([x, y, z] points, print space) and `options.radius`: the brush. A big
 * triangle (a CAD face) is painted whole by one dab, so with them every row is cut to the
 * brush's footprint, and rows are placed through the dabs, not across the triangles.
 * `options.occupied(x, y, z)`: is a wall already standing at this point?
 * `options.slide(a, b)`: the line a refused stretch can stand on instead (`{ a, b }`), or null.
 * `options.sameLedge(p, q)`, `options.clear(l, m)`: are two points under one overhang; do two
 * lines' walls keep clear of each other? With them, a slid wall may stand within `clearance`
 * of one of this stroke's under another overhang, when the two keep clear.
 */
export function paintedLines(tris, faces, topo, build, options = {}) {
  const cfg = { ...PAINT, ...options };
  const lines = [];
  let held = 0, refused = 0, covered = 0;
  // Stretches nothing could be stood under where they were painted are tried again last,
  // slid clear of the part (`cfg.slide`, nudge.js), so no wall that builds in place changes
  // or is lost to one that moved. A slid wall keeps off the standing walls and this stroke's
  // others; the pieces of its own stretch lie end to end with it, as halves always do.
  const missed = [];
  const points = ({ a, b }) => {
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / cfg.sample));
    return Array.from({ length: n + 1 }, (_, i) => [0, 1, 2].map((k) => a[k] + ((b[k] - a[k]) * i) / n));
  };
  const slidTo = (own) => (a, b) => {
    const line = cfg.slide(a, b);
    if (!line) return null;
    const mine = points(line);
    if (cfg.occupied && mine.some((p) => cfg.occupied(...p))) return null;
    return lines.slice(0, own).some((l) => {
      const close = points(l).flatMap((q) => mine.filter((p) => Math.hypot(p[0] - q[0], p[1] - q[1]) <= cfg.clearance
        && Math.abs(p[2] - q[2]) <= cfg.clearZ).map((p) => [p, q]));
      if (!close.length) return false;
      return !cfg.sameLedge || close.some(([p, q]) => cfg.sameLedge(p, q)) || !cfg.clear(line, l);
    }) ? null : line;
  };
  const inPlace = (a, b) => (build(a, b) ? { a, b } : null);
  const offer = (a, b, depth, stand = inPlace) => {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < cfg.minLen - SLACK) { refused++; return; }
    const line = stand(a, b);
    if (line) { lines.push(line); return; }
    if (depth >= cfg.maxDepth || len < 2 * cfg.minPiece) { refused++; return; }
    const t = 0.5, g = 0.5 / len;   // a half mm of air between the halves
    const at = (s) => [a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s, a[2] + (b[2] - a[2]) * s];
    offer(a, at(t - g), depth + 1, stand);
    offer(at(t + g), b, depth + 1, stand);
  };
  const lay = (a, b) => {
    const kept = lines.length, no = refused;
    offer(a, b, 0);
    if (cfg.slide && lines.length === kept) { refused = no; missed.push([a, b]); }
  };
  // a stretch, less what a wall already holds: each uncovered run goes on to be built
  const stretch = (a, b) => {
    if (!cfg.occupied) { lay(a, b); return; }
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.max(1, Math.ceil(len / cfg.sample));
    const at = (i) => [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n, a[2] + ((b[2] - a[2]) * i) / n];
    let from = -1, any = false;
    for (let i = 0; i <= n + 1; i++) {
      const free = i <= n && !cfg.occupied(...at(i));
      if (!free && i <= n) any = true;
      if (free && from < 0) from = i;
      if (!free && from >= 0) {
        const p = at(from), q = at(i - 1);
        if (Math.hypot(q[0] - p[0], q[1] - p[1]) >= cfg.minLen - SLACK) lay(p, q);
        from = -1;
      }
    }
    if (any) covered++;
  };
  const r = cfg.radius ?? 0, dabs = cfg.dabs ?? null;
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
    let v0 = Infinity, v1 = -Infinity, x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const f of group) for (let i = 0; i < 3; i++) {
      const x = tris[f * 9 + i * 3], y = tris[f * 9 + i * 3 + 1];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    for (const p of tri) for (const q of p) { if (q[1] < v0) v0 = q[1]; if (q[1] > v1) v1 = q[1]; }
    let centres = [];
    let mine = null;
    if (dabs) {
      // the brush's dabs on this patch; a row goes through a dab not yet within reach of one
      mine = dabs.filter((d) => d[0] >= x0 - r && d[0] <= x1 + r && d[1] >= y0 - r && d[1] <= y1 + r);
      if (!mine.length) continue;
      const reach = Math.min(Math.max(r, cfg.pitch / 2), cfg.pitch);
      for (const v of mine.map((d) => d[0] * vx + d[1] * vy).sort((p, q) => p - q)) {
        if (centres.every((c) => Math.abs(c - v) > reach)) centres.push(v);
      }
    } else {
      const rows = Math.max(1, Math.ceil((v1 - v0) / cfg.pitch));
      for (let k = 0; k < rows; k++) centres.push(v0 + ((k + 0.5) * (v1 - v0)) / rows);
    }
    for (const c of centres) {
      const spans = [], whole = [];
      for (const p of tri) {
        const x = crossing(p, c);
        if (!x) continue;
        whole.push(x);
        if (!mine) { spans.push(x); continue; }
        spans.push(...clipToBrush(x, c, ux, uy, vx, vy, mine, r));
      }
      spans.sort((p, q) => p[0] - q[0]);
      const runs = [];
      for (const s of spans) {
        const last = runs[runs.length - 1];
        if (last && s[0] <= last[2] + cfg.mergeGap) {
          if (s[2] > last[2]) { last[2] = s[2]; last[3] = s[3]; }
        } else runs.push(s.slice());
      }
      const us = mine?.map((d) => d[0] * ux + d[1] * uy);
      const full = runs.filter((q) => q[2] - q[0] >= cfg.minLen + SLACK);
      for (const run of runs) {
        // a widened one gives way to a stretch long enough by itself, and to one widened before it
        if (mine && grow(run, whole, us, cfg)) {
          if (full.some((q) => run[0] < q[2] + cfg.mergeGap && q[0] < run[2] + cfg.mergeGap)) { refused++; continue; }
          full.push(run);
        }
        const [u0, z0, u1, z1] = run;
        stretch([u0 * ux + c * vx, u0 * uy + c * vy, z0], [u1 * ux + c * vx, u1 * uy + c * vy, z1]);
      }
    }
  }
  for (const [a, b] of missed) offer(a, b, 0, slidTo(lines.length));
  return { lines, held, refused, covered };
}
