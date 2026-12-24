/**
 * Which red counts, and what holds it -- the one rule the engine and the coverage
 * scoreboard (prototype/examples/held.js, probe.js) share, so the engine's Full
 * coverage fill pass aims at exactly the number the scoreboard reports.
 *
 * Policy 2026-10-05: every red face must get something, except a TINY HOLE's
 * ceiling (a model issue -- it stays flagged, unsupported); the NEAR-PLATE strip
 * is reported apart until a shim is coupon-tested. Every other overhang face is
 * MUST.
 *
 * A face is HELD (reachOf) when a wall-top point lies within R of its centroid in
 * plan and 0..1.5 mm below it, or it sits on the plate (z < PLATE_Z).
 */
import { surfaceHitsAt } from '../prop/surface.js';
import { seatedPartTris } from './seating.js';

export const PLATE_Z = 0.6;   // a face this low is held by the plate itself

/**
 * reachOf(tops, R)(x, y, z): is there a wall-top point within R of (x, y) in plan
 * and 0..1.5 mm under z? The tops are gridded by plan cell, so a 1M-face mini
 * isn't faces x tops. `add(p)` grows the set (the fill pass adds its walls').
 *
 * Each cell keeps its points sorted by z, so a query reads only the ones in its
 * 0..1.5 mm window (a glove web at X30: 193M points read for 6.7M queries, 10% of
 * them in the window). The window is found with the same `cz - z` tests the scan
 * made, so it holds exactly the points the scan would have measured; a point with
 * a z that isn't a number (it can't be sorted) is measured as before. The answer is
 * whether any point reaches, so the order they're read in can't change it.
 */
export function reachOf(tops, R) {
  const cell = Math.max(R, 1), grid = new Map();
  const key = (i, j) => i * 100003 + j;
  const add = (p) => {
    const k = key(Math.floor(p[0] / cell), Math.floor(p[1] / cell));
    let c = grid.get(k); if (!c) grid.set(k, (c = { z: [], odd: null }));
    const z = p[2];
    if (z !== z) { (c.odd ??= []).push(p); return; }   // NaN
    // insert after every point at or below z
    const a = c.z;
    let lo = 0, hi = a.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (a[m][2] <= z) lo = m + 1; else hi = m; }
    a.splice(lo, 0, p);
  };
  for (const p of tops) add(p);
  // (squared distances: Math.hypot is slow, and this runs per red sample x wall point)
  const R2 = R * R;
  const reaches = (c, cx, cy, cz) => {
    const a = c.z;
    // the first point not more than 1.5 mm under: cz - z falls as z rises
    let lo = 0, hi = a.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (cz - a[m][2] > 1.5) lo = m + 1; else hi = m; }
    for (let k = lo; k < a.length; k++) {
      const p = a[k];
      if (cz - p[2] < -0.05) break;      // above the window, and so is the rest
      const dx = cx - p[0], dy = cy - p[1];
      if (dx * dx + dy * dy <= R2) return true;
    }
    if (c.odd) {
      for (const p of c.odd) {
        const dz = cz - p[2];
        if (dz < -0.05 || dz > 1.5) continue;
        const dx = cx - p[0], dy = cy - p[1];
        if (dx * dx + dy * dy <= R2) return true;
      }
    }
    return false;
  };
  const near = (cx, cy, cz) => {
    const gi = Math.floor(cx / cell), gj = Math.floor(cy / cell);
    // the query's own cell first: most queries that reach, reach there
    const own = grid.get(key(gi, gj));
    if (own && reaches(own, cx, cy, cz)) return true;
    for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
      if (di === 0 && dj === 0) continue;
      const c = grid.get(key(gi + di, gj + dj));
      if (c && reaches(c, cx, cy, cz)) return true;
    }
    return false;
  };
  near.add = add;
  return near;
}

export const MUST = 0, HOLE = 1, LOW = 2;
// BARE: overhang the user marked Leave bare (fins/leavebare.js, `res.leaveBare`).
// Excluded like a small hole's ceiling, but said apart: the user chose it.
export const BARE = 3;
// A TINY HOLE is a horizontal bore this wide or less (Matthew 2026-10-05: ~6 mm;
// the DRO housing's top-plate holes are 3 mm). Its ceiling's overhang band (normal
// past 45deg) is a chord of 0.71 x the diameter, so a patch narrower than that,
// with part under it within the diameter and part either side just under its
// apex, is a hole's ceiling. A mini's sleeve over an arm has air on one side.
const HOLE_D = 6.0;
// The NEAR-PLATE strip: under the squat-wall floor (0.6 wall + 0.2 gap), where no
// wall fits (prop/config.js minHeightSquat). Below 0.6 the plate already holds it
// (heldFaces), so what LOW leaves unheld is 0.6-0.82.
export const LOW_Z = 0.82;

/**
 * Per overhang face (`res.over`), its class: MUST, HOLE or LOW (Uint8Array,
 * indexed by face; 0 for faces that aren't overhang). Faces are grouped into
 * connected patches (topo adjacency), and a patch is a HOLE as a whole; LOW is
 * per face, since a curved underside runs from the plate up through it.
 */
export function classify(topo, res, rot) {
  // A generation's placement view carries the classification of the ORIGINAL
  // overhangs. Reuse it across races and fill; never cache on analyze's mutable
  // scratch buffers or on the topology (a later build may have a different pose).
  if (res.coverageClasses) return res.coverageClasses;
  const { pos, nFaces, adjA, adjB, nrm, area } = topo;
  const off = res.offset;
  const cls = new Uint8Array(nFaces);
  const seat = (o) => [rot[0] * pos[o] + rot[3] * pos[o + 1] + rot[6] * pos[o + 2] + off.x,
    rot[1] * pos[o] + rot[4] * pos[o + 1] + rot[7] * pos[o + 2] + off.y,
    rot[2] * pos[o] + rot[5] * pos[o + 1] + rot[8] * pos[o + 2] + off.z];
  // connected overhang patches, union-find over shared edges
  const parent = new Int32Array(nFaces).map((_, i) => i);
  const find = (i) => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  for (let k = 0; k < adjA.length; k++) {
    const a = adjA[k], b = adjB[k];
    if (res.over[a] && res.over[b]) parent[find(a)] = find(b);
  }
  const patches = new Map();
  for (let f = 0; f < nFaces; f++) if (res.over[f]) {
    const r = find(f);
    let p = patches.get(r); if (!p) patches.set(r, (p = []));
    p.push(f);
  }
  // These few hole-recognition probes often land exactly on a CAD tessellation
  // seam. Counting each incident triangle as a separate crossing can turn air
  // into solid (or invent a floor). Use the existing seated vertical probes,
  // count a coincident surface once, and cancel opposite-facing tangent hits.
  // Keep this local: automatic exclusion must not change collision predicates.
  let tris;
  const inside = (x, y, z) => {
    const hits = surfaceHitsAt(tris ??= seatedPartTris(topo, rot, off), x, y).filter(([h]) => h >= z - 1e-9).sort((a, b) => a[0] - b[0]);
    let crossings = 0;
    for (let i = 0; i < hits.length;) {
      const height = hits[i][0];
      let up = false, down = false;
      do {
        up ||= hits[i][1] > 0;
        down ||= hits[i][1] < 0;
        i++;
      } while (i < hits.length && Math.abs(hits[i][0] - height) < 1e-7);
      if (up !== down) crossings++;
    }
    return (crossings & 1) === 1;
  };
  for (const faces of patches.values()) {
    // plan extent across the patch's minor axis (2D PCA of its vertices)
    const pts = [];
    let top = -Infinity;
    for (const f of faces) for (let i = 0; i < 3; i++) {
      const v = seat(f * 9 + i * 3);
      pts.push(v);
      if (v[2] > top) top = v[2];
    }
    let mx = 0, my = 0;
    for (const v of pts) { mx += v[0]; my += v[1]; }
    mx /= pts.length; my /= pts.length;
    let sxx = 0, sxy = 0, syy = 0;
    for (const v of pts) { const dx = v[0] - mx, dy = v[1] - my; sxx += dx * dx; sxy += dx * dy; syy += dy * dy; }
    const tr = sxx + syy, det = sxx * syy - sxy * sxy;
    const lam = tr / 2 + Math.sqrt(Math.max(0, (tr * tr) / 4 - det));
    let ux = sxy, uy = lam - sxx;
    if (Math.hypot(ux, uy) < 1e-9) { ux = 1; uy = 0; }
    const un = Math.hypot(ux, uy); ux /= un; uy /= un;
    // Across the bore is whichever axis has part on BOTH sides: a short bore (a hole
    // through a 3 mm plate) is about as long as it is wide, so the principal axis
    // can land either way (the DRO's top-plate holes: 2.9 x 3.2 mm).
    const extent = (ax, ay) => {
      let lo = Infinity, hi = -Infinity;
      for (const v of pts) { const t = (v[0] - mx) * ax + (v[1] - my) * ay; lo = Math.min(lo, t); hi = Math.max(hi, t); }
      return hi - lo;
    };
    // probed from the patch's plan centre at the apex height: the highest vertex
    // itself can sit at the bore's mouth, on the plate's face, where every probe
    // grazes the boundary
    const z = top - 0.5;                     // just under the apex
    const apex = [mx, my, top];
    // part either side, equally far: a round bore is symmetric about its apex
    const wallAt = (ax, ay, sg) => {
      for (let d = 0.25; d <= HOLE_D / 2 + 1; d += 0.25) if (inside(apex[0] + sg * ax * d, apex[1] + sg * ay * d, z)) return d;
      return null;
    };
    const walled = (ax, ay) => {
      const a = wallAt(ax, ay, 1), b = wallAt(ax, ay, -1);
      return a !== null && b !== null && Math.abs(a - b) <= 0.5;
    };
    // a CYLINDER: every ceiling face's normal is square to the bore axis, which
    // runs across the walled direction (a goblin's armpit is walled and floored
    // too, and was 90 of its 106 mm2 of overhang until this)
    const square = (ax, ay) => {
      let off = 0, tot = 0;
      for (const f of faces) {
        const n = [0, 1, 2].map((k) => rot[k] * nrm[f * 3] + rot[3 + k] * nrm[f * 3 + 1] + rot[6 + k] * nrm[f * 3 + 2]);
        off += area[f] * Math.abs(n[0] * -ay + n[1] * ax);   // component along the bore (ax,ay rotated 90deg)
        tot += area[f];
      }
      return tot > 0 && off / tot < 0.15;
    };
    const narrow = (ax, ay) => extent(ax, ay) <= 0.71 * HOLE_D + 0.25 && walled(ax, ay) && square(ax, ay);
    // and a CEILING: some face within ~14deg of straight down -- a bore's apex or a
    // slot's flat roof. A V-notch (the Bosch vac's toothed ring) passes every test
    // above and is no bridge; only some of its identical teeth did, on probe noise.
    let roof = false;
    for (const f of faces) {
      if (rot[2] * nrm[f * 3] + rot[5] * nrm[f * 3 + 1] + rot[8] * nrm[f * 3 + 2] < -0.97) { roof = true; break; }
    }
    // the probes start at the patch's plan centre, so that must be AIR: a flat collar
    // round a post (a mini's crossguard, a bolt head) has its centre over the stem,
    // where every probe lands in part at once and the collar read as a hole (review)
    let hole = roof && !inside(apex[0], apex[1], z) && (narrow(-uy, ux) || narrow(ux, uy));
    if (hole) {
      // under the apex: the bore's floor within a diameter
      let floor = false;
      for (let d = 0.5; d <= HOLE_D + 1e-9 && !floor; d += 0.5) floor = inside(apex[0], apex[1], apex[2] - d);
      hole = floor;
    }
    for (const f of faces) {
      if (res.leaveBare?.[f]) { cls[f] = BARE; continue; }
      if (hole) { cls[f] = HOLE; continue; }
      let cz = 0;
      for (let i = 0; i < 3; i++) cz += seat(f * 9 + i * 3)[2] / 3;
      cls[f] = cz < LOW_Z ? LOW : MUST;
    }
  }
  return cls;
}

/**
 * Automatic placement targets, without changing the caller's red/highlight mask
 * or removing any geometry from collision/floor probes. classify labels whole
 * connected overhang patches, so a kept region is either a hole or not a hole.
 * The excluded face mask also stops wedge/curved passes, whose targets can grow
 * beyond analyze's kept regions, from putting a wall back inside a small bore.
 */
export function automaticTargets(topo, result, rot) {
  const coverageClasses = classify(topo, result, rot);
  const excludedSupportFaces = Uint8Array.from(coverageClasses, (c) => c === HOLE || c === BARE ? 1 : 0);
  const regions = result.regions.filter((r) => !excludedSupportFaces[r.faces[0]]);
  // (a patch is classed as a whole, so its first face names its class)
  const leftBareRegions = result.regions.filter((r) => coverageClasses[r.faces[0]] === BARE).length;
  const excludedSupportTris = [], excludedSupportVolumes = [];
  if (excludedSupportFaces.some(Boolean)) {
    const tris = seatedPartTris(topo, rot, result.offset);
    for (let f = 0; f < topo.nFaces; f++) if (excludedSupportFaces[f]) {
      for (let k = 0; k < 9; k++) excludedSupportTris.push(tris[f * 9 + k]);
      const a = Array.from(tris.slice(f * 9, f * 9 + 3));
      const b = Array.from(tris.slice(f * 9 + 3, f * 9 + 6));
      const c = Array.from(tris.slice(f * 9 + 6, f * 9 + 9));
      const x = (a[0] + b[0] + c[0]) / 3, y = (a[1] + b[1] + c[1]) / 3;
      const z = (a[2] + b[2] + c[2]) / 3;
      // The actual upward-facing floor, not another diameter or cavity rule.
      // A triangular prism conservatively reserves the space below this roof
      // in Full's existing triangle-box collision grid. Keep the source intact.
      let floor = -Infinity;
      for (const [h, nz] of surfaceHitsAt(tris, x, y)) {
        if (nz > 0 && h < z - 1e-6) floor = Math.max(floor, h);
      }
      if (!Number.isFinite(floor)) continue;
      const A = [a[0], a[1], floor], B = [b[0], b[1], floor], C = [c[0], c[1], floor];
      excludedSupportVolumes.push(a, b, c, A, B, C,
        a, b, B, a, B, A, b, c, C, b, C, B, c, a, A, c, A, C);
    }
  }
  return {
    ...result, regions, coverageClasses, excludedSupportFaces, excludedSupportTris, excludedSupportVolumes,
    smallHoleRegions: result.regions.length - regions.length - leftBareRegions, leftBareRegions,
  };
}

// A fill/row line can cross a ceiling it was not aimed at. Test its settled
// contact stations against the excluded surfaces, while retaining the COMPLETE
// model for every floor and clearance probe. Draw's half-mm settling allowance
// is used here too; this is a target veto, not another hole-size heuristic.
export function touchesSmallHole(result, line) {
  const tris = result.excludedSupportTris;
  return !!tris?.length && line.some((p) => surfaceHitsAt(tris, p[0], p[1])
    .some(([z]) => Math.abs(z - p[2]) <= 0.5));
}
