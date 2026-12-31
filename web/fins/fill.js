/**
 * FULL COVERAGE -- the fill pass (local issue 036; Matthew 2026-10-05: "if we have
 * red overhang we have to have something, somehow"). Runs after Auto's walls,
 * wedges and last resort in mode 'full' (on traced fins, the default, after them and
 * the wedges: fins/traced.js); traced Auto also runs it under a region left mostly bare.
 *
 * What it aims at is the coverage scoreboard's number: the MUST red (coverage.js
 * classify -- every overhang face but a tiny hole's ceiling and the near-plate
 * strip) that no wall top reaches (coverage.js reachOf). That red is sampled into
 * points, and walls are added one at a time, each built by Draw's builder
 * (draw.js drawnWall -- part-attached, plate, squat fallback, tines: the path a
 * hand-drawn wall takes, which is the reliable one).
 *
 * CONNECTED, like a slicer's support areas. A slicer grows each layer's overhang
 * and merges what touches, so islands a few mm apart share one support; a mini
 * drawn by hand took one long wall top to bottom across several red patches and
 * printed well. So the points are grouped by DISTANCE (FILL.link in plan, and not
 * one above the other), not by region, and a wall's line may cross a gap of up to
 * FILL.bridge between patches -- one longer wall instead of a stub per patch.
 *
 * THE LINE. Not a PCA axis (a square patch's eigenvector snaps to 45deg -- the old
 * auto-placer's diagonal walls): FILL.dirs directions are each slid across the
 * group, and the line that keeps the most red area within reach wins, x or y on a
 * near-tie; the best few are also tried shifted a few mm across themselves, and
 * every direction at its heaviest FILL.narrow band (a hem ring: a line that hugs
 * its edge, not one across the leg inside it). Its ends are the outermost red it
 * serves. When no line across a group builds, it is tried patch by patch around
 * its densest red (FILL.local): an upright figure's group is a hem, both arms and
 * the hands at one height, and every line across all that met the first wall.
 *
 * ROWS FIRST (opts.longWalls, the Long walls box, on unless false): before any of
 * that, rows of long walls along the model's length (fins/rows.js, fins/field.js), the
 * way a wall drawn by hand runs -- the patch lines here then take what the rows leave.
 * Not with the slider under FILL.sparseBelow (one wall per group is its own promise).
 *
 * THE SLIDER. Wide-face coverage (opts.coverage) sets how much gets added, so
 * there is no wall-count field: below FILL.sparseBelow every group gets at most
 * ONE wall ("something" under every red patch); from there up, walls are added
 * until every point is within reach, the reach tightening from
 * maxUnsupportedSpan/2 (6 mm, the scoreboard's held rule) at the middle to
 * FILL.denseReach at the right.
 *
 * ISLAND STARTS (opts.islands, web/islands.js; local issue 041): a boss end or a
 * peg tip whose first layer starts in midair, no face there red. LAST, once the red
 * has every wall it gets (taken in the same pass, they cost the red room: a snowman
 * mini lost 4.6 points), with its own FILL.islandWalls budget past the caps. Each
 * start's points are targets [x, y, z, w, island], FILL.islandW a point, so a wall
 * under one alone passes minGain. A start is held only by a wall top within
 * FILL.islandReach under it, not the 6 mm bridging reach: a layer that begins in
 * midair can't bridge to a wall beside it. Not counted in the bare mm2; a start
 * left bare is returned (`unserved.islands`), like the red.
 *
 * GUARDRAILS. A wall is kept only if it holds new red and keeps PROP.sideClear off
 * every support already built (fused walls don't break away) -- from its floor up:
 * a wall on the part (a chin over the chest) has no plate foot to keep clear. FILL.maxWalls,
 * maxTries and maxChecks bound the work -- counts, not a clock, so the output is the same
 * on every machine. Red no wall can reach is returned (`unserved`), never hidden:
 * quality first, surface the dropped overhang.
 */
import { drawnLine, DRAW_MIN_LEN } from '../draw.js';
import { BRACE, braceWall, footFor, PART_BAND, PROP, surfaceHitsAt, TIE, tieWalls } from '../prop.js';
import { classify, reachOf, PLATE_Z, MUST, touchesSmallHole } from './coverage.js';
import { seatedPartTris } from './seating.js';
import { headingField } from './field.js';
import { rowWalls } from './rows.js';
import { wallsAcrossCuts } from './stepsplit.js';
import { heldCapture, keepTines, restoreTines } from './heldtines.js';
import { footLine } from './footclear.js';
import { boxInAreas, nearArea, trisInAreas } from './keepout.js';

export const FILL = {
  sample: 1.0,       // mm: leftover red is merged into points this far apart
  link: 12.0,        // mm in plan: points this close are one group (maxUnsupportedSpan)
  narrow: 1.0,       // mm: each direction also tried at its heaviest band this narrow (a hem ring's edge)
  local: 6.0,        // mm: a group no line across builds on is tried patch by patch, this radius...
  localZ: 3.0,       // ...and this far up or down (a hem, a chin, a hand)
  bridge: 8.0,       // mm: a line may cross this much plan gap between red it serves
  dirs: 12,          // line directions tried, 180 / dirs apart
  axisBias: 0.97,    // a diagonal must serve 1/0.97 x an x/y line's red to beat it
  bestDirs: 3,       // directions tried per group, best first...
  shifts: [-2, 2, -4, 4], // ...each also this many mm across itself (off a wall's foot)
  sparseBelow: 0.25, // coverage under this: one wall per group, then stop
  denseReach: 4.0,   // mm: the reach at coverage 1 (the middle is maxUnsupportedSpan/2)
  minGain: 0.5,      // mm2 of new red a wall must hold to be kept
  islandReach: 2.0,  // mm in plan: a wall top this close under an island start holds it
  islandW: 1.0,      // weight of one island point (a 1 mm cell of red), so one alone passes minGain
  islandWalls: 20,   // the island pass's walls past maxWalls (and 3x that in tries, 50x in checks)
  maxStep: 2.5,      // mm: a line's top may climb or drop this much between stations
  redNear: 1.5,      // mm: a station this close to leftover red counts toward its stretch
  maxWalls: 40,
  maxTries: 120,     // drawnWall calls, kept or not
  groupTries: 12,     // drawnWall calls one group gets before its red is given up on
  maxChecks: 2000,   // line checks (underStretch, then settledStretch; both gridded), built or not
};

// `opts.stocky` (Auto's traced fallback, fins/traced.js): a wall under minSpan stays no
// taller than maxShortAspect x its length, Auto's last-resort rule -- not a toothpick.
// Full builds without it, as it always has.
// `opts.swayKeepOut` (Auto's traced fallback with Sway on): the brace feet found before any
// wall, [{ foot: [a, b], need }] -- a fill wall within `need` of one is refused, as the
// traced fins stop short of them
function inKeepOut(r, keepOut) {
  return footLine(r).some((p) => nearKeepOut(p, keepOut));
}

/** True when point p is within `need` of a brace foot in keepOut ([{ foot: [a, b], need }]),
 *  or of the user's Keep out areas ({ areas, need(p) }: the wall's own foot there). */
export function nearKeepOut(p, keepOut) {
  for (const k of keepOut) {
    if (k.areas) { if (nearArea(p[0], p[1], k.areas, k.need(p))) return true; continue; }
    const { foot: [a, b], need } = k;
    const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy;
    const t = L2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2)) : 0;
    if (Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dy * t) < need) return true;
  }
  return false;
}

function toothpick(r) {
  const top = r.top ?? [];
  if (top.length < 2) return false;
  let len = 0, hi = -Infinity;
  for (let i = 0; i < top.length; i++) {
    if (i) len += Math.hypot(top[i][0] - top[i - 1][0], top[i][1] - top[i - 1][1]);
    hi = Math.max(hi, top[i][2] - PROP.gap);
  }
  if (r.partAttached && Number.isFinite(r.height)) hi = r.height;
  return len < PROP.minSpan && hi > PROP.maxShortAspect * len;
}

/** The reach the slider asks for: R(0.5) = 6 mm (the held rule), R(1) = denseReach. */
export function fillReach(coverage) {
  const r0 = PROP.maxUnsupportedSpan / 2;
  if (coverage <= 0.5) return r0;
  return r0 + (FILL.denseReach - r0) * Math.min(1, (coverage - 0.5) / 0.5);
}

/**
 * One key per (i, j, k) cell, as the string `${i},${j},${k}` was: a number while each
 * index is within +-2^16 (65 m at FILL.sample), which a Map hashes far faster than a
 * string built for every red sample; past that, or not a number, the string itself.
 * A number and a string never collide, and Map treats -0 and 0 as one key, as the
 * string did ("0"), so the cells and their order are the same.
 */
const CELL_SPAN = 65536;
function cellKey(i, j, k) {
  if (Math.abs(i) < CELL_SPAN && Math.abs(j) < CELL_SPAN && Math.abs(k) < CELL_SPAN) {
    return ((i + CELL_SPAN) * 2 * CELL_SPAN + (j + CELL_SPAN)) * 2 * CELL_SPAN + (k + CELL_SPAN);
  }
  return `${i},${j},${k}`;
}

/**
 * Leftover MUST red as points [x, y, z, area], merged into FILL.sample cells. A
 * big CAD triangle is subdivided first (a cube face is two triangles: its
 * centroid alone would call the whole face held or bare). `regions` (a Set, or
 * null for all) keeps only those regions' faces.
 */
function leftoverPoints(topo, result, rot, near, cls, regions = null, sourceFaces = null) {
  const { pos } = topo, off = result.offset;
  const seat = (o) => [rot[0] * pos[o] + rot[3] * pos[o + 1] + rot[6] * pos[o + 2] + off.x,
    rot[1] * pos[o] + rot[4] * pos[o + 1] + rot[7] * pos[o + 2] + off.y,
    rot[2] * pos[o] + rot[5] * pos[o + 1] + rot[8] * pos[o + 2] + off.z];
  const s = FILL.sample, cells = new Map();
  let only = null;
  if (regions) {
    only = new Uint8Array(topo.nFaces);
    for (const ri of regions) for (const f of result.regions[ri]?.faces ?? []) only[f] = 1;
  }
  const put = (x, y, z, a, face) => {
    if (z < PLATE_Z || near(x, y, z)) return;
    const k = cellKey(Math.floor(x / s), Math.floor(y / s), Math.floor(z / s));
    let c = cells.get(k);
    if (c) { c[0] += x * a; c[1] += y * a; c[2] += z * a; c[3] += a; }
    else { c = [x * a, y * a, z * a, a]; cells.set(k, c); }
    if (sourceFaces) (c[4] ??= new Set()).add(face);
  };
  for (let f = 0; f < topo.nFaces; f++) {
    if (!result.over[f] || cls[f] !== MUST || (only && !only[f])) continue;
    const A = seat(f * 9), B = seat(f * 9 + 3), C = seat(f * 9 + 6);
    const edge = Math.max(Math.hypot(B[0] - A[0], B[1] - A[1], B[2] - A[2]),
      Math.hypot(C[0] - B[0], C[1] - B[1], C[2] - B[2]), Math.hypot(A[0] - C[0], A[1] - C[1], A[2] - C[2]));
    const n = Math.max(1, Math.ceil(edge / s));
    const a = topo.area[f] / (n * n);
    // n x n sub-triangles: centroids on the barycentric grid
    for (let i = 0; i < n; i++) for (let j = 0; i + j < n; j++) {
      for (const [u, v] of i + j < n - 1 ? [[i + 1 / 3, j + 1 / 3], [i + 2 / 3, j + 2 / 3]] : [[i + 1 / 3, j + 1 / 3]]) {
        const bu = u / n, bv = v / n, bw = 1 - bu - bv;
        put(bw * A[0] + bu * B[0] + bv * C[0], bw * A[1] + bu * B[1] + bv * C[1], bw * A[2] + bu * B[2] + bv * C[2], a, f);
      }
    }
  }
  return [...cells.values()].map((c) => {
    if (sourceFaces) sourceFaces.push([...c[4]].sort((a, b) => a - b));
    return [c[0] / c[3], c[1] / c[3], c[2] / c[3], c[3]];
  });
}

/**
 * Each MUST red sample point of `faces` (indices, or null for every face) as
 * fn(x, y, z, area, face, u, v, n): leftoverPoints' sub-triangle points, before any
 * merging. (u, v) is the point on the face's n x n grid: u toward its second
 * corner, v toward its third (web/coverageshade.js draws the sub-triangles).
 */
export function eachRedSample(topo, result, rot, cls, faces, fn) {
  const { pos } = topo, off = result.offset, s = FILL.sample;
  const seat = (o) => [rot[0] * pos[o] + rot[3] * pos[o + 1] + rot[6] * pos[o + 2] + off.x,
    rot[1] * pos[o] + rot[4] * pos[o + 1] + rot[7] * pos[o + 2] + off.y,
    rot[2] * pos[o] + rot[5] * pos[o + 1] + rot[8] * pos[o + 2] + off.z];
  const one = (f) => {
    if (!result.over[f] || cls[f] !== MUST) return;
    const A = seat(f * 9), B = seat(f * 9 + 3), C = seat(f * 9 + 6);
    const edge = Math.max(Math.hypot(B[0] - A[0], B[1] - A[1], B[2] - A[2]),
      Math.hypot(C[0] - B[0], C[1] - B[1], C[2] - B[2]), Math.hypot(A[0] - C[0], A[1] - C[1], A[2] - C[2]));
    const n = Math.max(1, Math.ceil(edge / s)), a = topo.area[f] / (n * n);
    for (let i = 0; i < n; i++) for (let j = 0; i + j < n; j++) {
      for (const [u, v] of i + j < n - 1 ? [[i + 1 / 3, j + 1 / 3], [i + 2 / 3, j + 2 / 3]] : [[i + 1 / 3, j + 1 / 3]]) {
        const bu = u / n, bv = v / n, bw = 1 - bu - bv;
        const z = bw * A[2] + bu * B[2] + bv * C[2];
        if (z < PLATE_Z) continue;
        fn(bw * A[0] + bu * B[0] + bv * C[0], bw * A[1] + bu * B[1] + bv * C[1], z, a, f, u, v, n);
      }
    }
  };
  if (faces) for (const f of faces) one(f);
  else for (let f = 0; f < topo.nFaces; f++) one(f);
}

/**
 * The MUST red's area left by each of `nears` ([(x, y, z) => held], mm2 each), summed
 * straight off the sample points: an area doesn't depend on how they merge into cells,
 * so this is leftoverPoints' area without the cells. `faces`: as eachRedSample.
 */
function redLeft(topo, result, rot, cls, faces, nears) {
  const out = nears.map(() => 0);
  eachRedSample(topo, result, rot, cls, faces, (x, y, z, a) => {
    for (let k = 0; k < nears.length; k++) if (!nears[k](x, y, z)) out[k] += a;
  });
  return out;
}

/**
 * bareArea's { area, total } and, per region of result.regions, its red and what
 * `built`'s walls leave of it ({ regionTotal, regionBare }, mm2), in ONE pass over
 * the red: Auto's traced fins need both (their unserved count, the readout), and each
 * pass tests millions of sample points. `tops` counts the wall-top points measured,
 * so a caller can tell whether walls were added since.
 */
export function bareMeasure(topo, result, rot, opts, built) {
  const tops = [];
  for (const w of built.fins ?? []) if (w.kind !== 'sway') for (const p of w.line ?? []) tops.push(p);
  const near = reachOf(tops, fillReach(Math.max(0, Math.min(1, opts.coverage ?? 0.5))));
  const cls = classify(topo, result, rot);
  const regionOf = new Int32Array(topo.nFaces).fill(-1);
  result.regions.forEach((g, ri) => { for (const f of g.faces) if (regionOf[f] < 0) regionOf[f] = ri; });
  const regionTotal = new Float64Array(result.regions.length), regionBare = new Float64Array(result.regions.length);
  let total = 0, area = 0;
  eachRedSample(topo, result, rot, cls, null, (x, y, z, a, f) => {
    total += a;
    const ri = regionOf[f];
    if (ri >= 0) regionTotal[ri] += a;
    if (tops.length && near(x, y, z)) return;
    area += a;
    if (ri >= 0) regionBare[ri] += a;
  });
  return { area, total, regionTotal, regionBare, tops: tops.length };
}

/**
 * The island starts (findIslands) not yet held, as targets [x, y, z, FILL.islandW, k]
 * -- each start's points merged into FILL.sample cells, k the start's index.
 */
function islandPoints(islands, held) {
  const s = FILL.sample, out = [];
  islands.forEach((isl, k) => {
    const cells = new Set();
    for (const p of isl.points) {
      const c = `${Math.floor(p[0] / s)},${Math.floor(p[1] / s)},${Math.floor(p[2] / s)}`;
      if (cells.has(c) || held(p[0], p[1], p[2])) continue;
      cells.add(c);
      out.push([p[0], p[1], p[2], FILL.islandW, k]);
    }
  });
  return out;
}

/** How many island starts the targets `pts` come from. */
const startsIn = (pts) => new Set(pts.filter((p) => p.length > 4).map((p) => p[4])).size;

/**
 * Groups of points (index arrays): linked when within FILL.link in plan and no
 * steeper than 45deg apart (plus a mm) -- red straight above other red is a
 * separate overhang, held by its own wall on the part below.
 */
function groupsOf(pts) {
  // Points sharing a box this wide and GROUP_Z tall are always linked (its diagonal is
  // under FILL.link, and heights under a mm apart pass at any distance), so each box is
  // joined whole and only box pairs still apart are tested, up to their first link.
  // Point by point, stacked overhangs (an auger's flights) took minutes: every point
  // met every flight above and below it. Which points link is unchanged, and so is the
  // order: groups by first member, members ascending.
  const L = FILL.link, W = L * 2 / 3, GROUP_Z = 1;
  const span = Math.ceil(L / W), rise = Math.ceil((L + 1) / GROUP_Z);
  const n = pts.length, parent = new Int32Array(n);
  for (let i = 0; i < n; i++) parent[i] = i;
  const find = (i) => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  const linked = (p, q) => {
    const d = Math.hypot(p[0] - q[0], p[1] - q[1]);
    return d <= L && Math.abs(p[2] - q[2]) <= d + 1;
  };
  const columns = new Map(), key = (i, j) => i * 100003 + j;
  for (let i = 0; i < n; i++) {
    const p = pts[i], gi = Math.floor(p[0] / W), gj = Math.floor(p[1] / W), gk = Math.floor(p[2] / GROUP_Z);
    const k = key(gi, gj);
    let col = columns.get(k); if (!col) columns.set(k, (col = { gi, gj, boxes: new Map() }));
    const box = col.boxes.get(gk);
    if (box) { box.at.push(i); parent[find(i)] = find(box.at[0]); } else col.boxes.set(gk, { gk, at: [i] });
  }
  for (const col of columns.values()) col.list = [...col.boxes.values()].sort((p, q) => p.gk - q.gk);
  const touch = (A, B) => {
    for (const i of A) for (const j of B) if (linked(pts[i], pts[j])) return true;
    return false;
  };
  for (const col of columns.values()) {
    for (let di = 0; di <= span; di++) for (let dj = di ? -span : 0; dj <= span; dj++) {
      const other = di || dj ? columns.get(key(col.gi + di, col.gj + dj)) : col;
      if (!other) continue;
      let from = 0;
      for (const A of col.list) {
        while (from < other.list.length && other.list[from].gk < A.gk - rise) from++;
        for (let m = from; m < other.list.length && other.list[m].gk <= A.gk + rise; m++) {
          const B = other.list[m], ra = find(A.at[0]), rb = find(B.at[0]);
          if (ra !== rb && touch(A.at, B.at)) parent[ra] = rb;
        }
      }
    }
  }
  const by = new Map();
  for (let i = 0; i < n; i++) { const r = find(i); const g = by.get(r); if (g) g.push(i); else by.set(r, [i]); }
  return [...by.values()];
}

/**
 * `pts` in order across each of the FILL.dirs directions, sorted once: the fill asks
 * for candidate lines hundreds of times over the same red, and sorting it again each
 * time was most of a big part's wait. across(d, pts, group) is the group's
 * { v: across-coordinate, i: index } in that order (ties by index, as a stable sort
 * of an ascending group gives).
 */
function laneOrder(all) {
  const N = all.length, id = new Map(all.map((p, k) => [p, k])), lanes = [];
  const slot = new Int32Array(N).fill(-1);
  const lane = (d, ux, uy) => {
    if (lanes[d]) return lanes[d];
    const v = new Float64Array(N);
    for (let k = 0; k < N; k++) v[k] = -uy * all[k][0] + ux * all[k][1];
    return (lanes[d] = { v, order: Int32Array.from(all.keys()).sort((a, b) => v[a] - v[b] || a - b) });
  };
  return (pts, group) => {
    const n = group.length, ids = new Int32Array(n);
    for (let k = 0; k < n; k++) ids[k] = id.get(pts[group[k]]);
    const few = n * 8 < N;         // a small patch: sorting it is less than a walk over all
    return (d, ux, uy) => {
      const { v: V, order } = lane(d, ux, uy), v = new Float64Array(n), at = new Int32Array(n);
      if (few) {
        const by = Int32Array.from(ids.keys()).sort((a, b) => V[ids[a]] - V[ids[b]] || a - b);
        for (let k = 0; k < n; k++) { v[k] = V[ids[by[k]]]; at[k] = group[by[k]]; }
        return { v, i: at };
      }
      for (let k = 0; k < n; k++) slot[ids[k]] = group[k];
      for (let k = 0, m = 0; k < N; k++) {
        const o = order[k];
        if (slot[o] >= 0) { v[m] = V[o]; at[m++] = slot[o]; slot[o] = -1; }
      }
      return { v, i: at };
    };
  };
}

/**
 * Candidate lines for a group, best first: for each direction, the offset whose
 * band (+-R across) holds the most red, split where the served red has a gap
 * wider than `bridge` along the line, the heaviest run kept. Each is
 * { a, b, weight, aims } with a, b = [x, y, zHint] and `aims` the indices it serves.
 */
function candidateLines(pts, group, R, bridge, lanes, narrow = false) {
  const ordered = lanes(pts, group);
  const dirs = [], narrowOut = [];
  for (let d = 0; d < FILL.dirs; d++) {
    const th = (Math.PI * d) / FILL.dirs, ux = Math.cos(th), uy = Math.sin(th);
    const axis = d === 0 || 2 * d === FILL.dirs;
    // slide a 2R window over the across-coordinate, heaviest window wins
    const across = ordered(d, ux, uy), { v: av, i: ai } = across;
    let best = -1, bestAt = 0, w = 0, lo = 0;
    for (let hi = 0; hi < av.length; hi++) {
      w += pts[ai[hi]][3];
      while (av[hi] - av[lo] > 2 * R) w -= pts[ai[lo++]][3];
      if (w > best) { best = w; bestAt = (av[lo] + av[hi]) / 2; }
    }
    const line = (off) => lineAt(pts, across, ux, uy, off, R, bridge, axis);
    const c = line(bestAt);
    if (c) dirs.push({ c, line, bestAt });
    if (narrow) {
      const N = FILL.narrow; let nb = -1, nAt = 0; w = 0; lo = 0;
      for (let hi = 0; hi < av.length; hi++) {
        w += pts[ai[hi]][3];
        while (av[hi] - av[lo] > 2 * N) w -= pts[ai[lo++]][3];
        if (w > nb) { nb = w; nAt = (av[lo] + av[hi]) / 2; }
      }
      const v = lineAt(pts, across, ux, uy, nAt, N, bridge, axis);
      if (v) narrowOut.push(v);
    }
  }
  // the best directions, each also SHIFTED across itself: the heaviest band's centre
  // often sits ~5 mm off a wall already built, inside its foot (a tall wall's is 3 mm
  // a side), and a line a few mm over clears it
  dirs.sort((p, q) => q.c.weight - p.c.weight);
  const out = [];
  for (const { c, line, bestAt } of dirs.slice(0, FILL.bestDirs)) {
    out.push(c);
    for (const s of FILL.shifts) { const v = line(bestAt + s); if (v) out.push(v); }
  }
  // all by the red they'd hold (stable: on a tie a direction's own line stays ahead of
  // its shifts; between directions, the better direction's lines come first), each
  // followed by its lines from an island start's end (lineAt's `ends`)
  return out.sort((p, q) => q.weight - p.weight).concat(narrowOut.sort((p, q) => q.weight - p.weight))
    .flatMap((c) => [c, ...(c.ends ?? [])]);
}

/** One candidate: the line along (ux, uy) at across-offset `off`, over the red within
 *  R of it, split at plan gaps over `bridge` with the heaviest run kept. */
function lineAt(pts, across, ux, uy, off, R, bridge, axis) {
  // (across is sorted, so the band is one stretch of it: search for its start)
  const { v: av, i: ai } = across;
  let at0 = 0;
  for (let hi = av.length; at0 < hi;) { const m = (at0 + hi) >> 1; if (av[m] - off < -R) at0 = m + 1; else hi = m; }
  const band = [];
  for (let k = at0; k < av.length && av[k] - off <= R; k++) { const i = ai[k]; band.push([ux * pts[i][0] + uy * pts[i][1], i]); }
  band.sort((p, q) => p[0] - q[0]);
  let run = null, cur = { from: 0, w: 0 };
  for (let k = 0; k < band.length; k++) {
    if (k > 0 && band[k][0] - band[k - 1][0] > bridge) cur = { from: k, w: 0 };
    cur.w += pts[band[k][1]][3];
    cur.to = k;
    if (!run || cur.w > run.w) run = { ...cur };
  }
  if (!run) return null;
  let t0 = band[run.from][0], t1 = band[run.to][0];
  const short = t1 - t0 < DRAW_MIN_LEN + 0.5, s0 = t0, s1 = t1;
  if (short) { const m = (t0 + t1) / 2; t0 = m - (DRAW_MIN_LEN + 0.5) / 2; t1 = m + (DRAW_MIN_LEN + 0.5) / 2; }
  // z hint at each end: the red nearest that end
  const zAt = (t) => {
    let z = 0, bd = Infinity;
    for (let k = run.from; k <= run.to; k++) { const dd = Math.abs(band[k][0] - t); if (dd < bd) { bd = dd; z = pts[band[k][1]][2]; } }
    return z;
  };
  const at = (t) => [ux * t - uy * off, uy * t + ux * off, zAt(t)];
  const aims = band.slice(run.from, run.to + 1).map(([, i]) => i);
  const weight = run.w * (axis ? 1 : FILL.axisBias);
  // an island start on a part's edge (an outside corner's tip): a line centred on it
  // is half in air, too short to build; one from the start each way along the line
  // keeps the side that runs up the part under it
  const ends = short && aims.every((i) => pts[i].length > 4)
    ? [[s0, s0 + DRAW_MIN_LEN + 0.5], [s1 - DRAW_MIN_LEN - 0.5, s1]].map(([u, v]) => ({ a: at(u), b: at(v), weight, aims }))
    : null;
  return { a: at(t0), b: at(t1), weight, aims, ends };
}

/**
 * The lowest top a line's station may have. Pass 1 asks for full walls (minHeight:
 * the plate rows and squat walls below that are Auto's). Pass 2 (`low`, patch by
 * patch, after pass 1's walls are in) goes down to drawnWall's squat floor,
 * minHeightSquat: a figure's cleat soles at 1.2-2.4 mm over the plate that Auto
 * dropped as slivers. Pass 1 at that floor spent the 40-wall cap on low walls first
 * and left a bust's chest bare.
 */
const lowest = (low) => (low ? PROP.minHeightSquat : PROP.minHeight) + PROP.gap;

/** boxGrid `skip` for a joined wall: the fill pass's own walls (never Auto's). */
const isFill = (tag) => !!tag?.fill;

/**
 * The stretch of candidate line `c` a wall can follow, checked BEFORE drawnWall
 * (which costs ~100 ms on a 250k-face part): stations every PROP.stationStep at
 * the surface nearest the line's height there (drawnLine's pick, through prop's
 * gridded surfaceHitsAt), cut wherever that surface faces UP (not an underside), or the top jumps more than FILL.maxStep (a line
 * grouped across a figure ran over its head: the top climbed to 32 mm on a 32 mm
 * mini), or the station's own wall would come within sideClear of a support
 * already built (`others`), so a line across an Auto wall splits there instead of
 * fusing to it. Of the stretches left, the one passing most leftover red
 * (`redAt`), as { a, b } surface points; null when none is DRAW_MIN_LEN long.
 * Between patches the underside still carries a bridge.
 */
function underStretch(c, tris, redAt, others, relax = null, low = false) {
  const dx = c.b[0] - c.a[0], dy = c.b[1] - c.a[1], len = Math.hypot(dx, dy);
  const n = Math.max(PROP.minStations - 1, Math.ceil(len / PROP.stationStep));
  const top = [];
  for (let k = 0; k <= n; k++) {
    const t = k / n, x = c.a[0] + dx * t, y = c.a[1] + dy * t, hint = c.a[2] + (c.b[2] - c.a[2]) * t;
    let hit = null;
    // the underside nearest the line's height here (drawnLine's `under` pick)
    for (const h of surfaceHitsAt(tris, x, y)) if (h[1] < 0 && (!hit || Math.abs(h[0] - hint) < Math.abs(hit[0] - hint))) hit = h;
    top.push(hit === null ? null : [x, y, hit[0], hit[1]]);
  }
  const ok = top.map((p) => {
    // too low for the wall asked for (`low`, settledStretch's): drawnWall refuses a
    // whole line for one station under minHeightSquat (a line down a cube's 40deg
    // underside to its plate edge)
    if (!p || p[3] >= 0 || p[2] < lowest(low)) return false;
    return stationClear(p, tris, others, relax);
  });
  let pick = null, from = -1, red = 0;
  const close = (to) => {
    if (from < 0 || to < from) return;
    const l = Math.hypot(top[to][0] - top[from][0], top[to][1] - top[from][1]);
    if (l >= DRAW_MIN_LEN && red > 0 && (!pick || red > pick.red)) pick = { a: top[from].slice(0, 3), b: top[to].slice(0, 3), red };
  };
  for (let i = 0; i < top.length; i++) {
    if (!ok[i]) { close(i - 1); from = -1; continue; }
    if (from >= 0 && Math.abs(top[i][2] - top[i - 1][2]) > FILL.maxStep) { close(i - 1); from = -1; }
    if (from < 0) { from = i; red = 0; }
    if (redAt(top[i])) red++;
  }
  close(top.length - 1);
  return pick;
}

/**
 * The same cut on drawnLine's SETTLED stations -- the top drawnWall actually builds
 * to, which the raw stations above only approximate (on a thin chair shell the
 * raw stretch's ends sent drawnWall to refuse three walls in four) -- cut wherever a station's surface faces UP or the top
 * jumps more than FILL.maxStep -- a line grouped across a figure ran over its head
 * (the top climbed to 32 mm on a 32 mm mini) -- or where the station's own wall would
 * come within sideClear of a support already built (`others`), so a line across an
 * Auto wall splits there instead of fusing to it. Of the stretches left, the one passing
 * most leftover red (`redAt`), as { a, b } surface points; null when none is
 * DRAW_MIN_LEN long. Between patches the underside still carries a bridge.
 */
function settledStretch(c, tris, redAt, others, relax = null, low = false) {
  const top = drawnLine(c.a, c.b, tris, PROP.stationStep, PART_BAND, true);
  if (!top) return null;
  const down = top.map((p) => {
    let best = null;
    for (const h of surfaceHitsAt(tris, p[0], p[1])) {
      const d = Math.abs(h[0] - p[2]);
      if (d < 1 && (!best || d < Math.abs(best[0] - p[2]))) best = h;
    }
    if (best === null || best[1] >= 0 || p[2] < lowest(low)) return false;
    return stationClear(p, tris, others, relax);
  });
  let pick = null, from = 0, red = 0;
  for (let i = 0; i <= top.length; i++) {
    const breaks = i === top.length || !down[i] || (i > from && Math.abs(top[i][2] - top[i - 1][2]) > FILL.maxStep);
    if (breaks) {
      const len = i > from ? Math.hypot(top[i - 1][0] - top[from][0], top[i - 1][1] - top[from][1]) : 0;
      if (len >= DRAW_MIN_LEN && red > 0 && (!pick || red > pick.red)) pick = { a: top[from], b: top[i - 1], red };
      // a jump starts the next stretch at this station; a face looking up skips it
      from = i < top.length && down[i] ? i : i + 1;
      red = from === i && i < top.length && redAt(top[i]) ? 1 : 0;
    } else if (redAt(top[i])) red++;
  }
  return pick;
}

/**
 * Does the wall at station p (its top, [x, y, z]) keep PROP.sideClear off every
 * support already built? Its stem runs from its floor to its top, with a foot
 * footFor(h) a side at the plate. `relax` (the second pass's retry), each part on
 * its own: `part` -- where part is under the station (a chin over the chest), from
 * that part up, where drawnWall stands it (part-attached); `flange` -- on the plate,
 * its flange may JOIN the flanges already there (one base under a crowded figure,
 * peeled off with all its walls) and only the stem above FLANGE_TOP keeps clear;
 * `join` -- the fill pass's own walls don't count at all (a wall that crosses or
 * butts into another fill wall is one support with it: a cleat sole at 45deg needs
 * walls down its slope, across the one along it). Auto's walls always do.
 * `plate` (Plate only, #218, on every try): any part between the station and the
 * plate refuses it here, before drawnWall is asked and refuses it at length.
 */
function stationClear(p, tris, others, relax = null) {
  const w = PROP.th / 2 + PROP.sideClear;
  const skip = relax?.join ? isFill : null;
  if (relax?.plate) {
    for (const h of surfaceHitsAt(tris, p[0], p[1])) if (h[0] < p[2] - 1 && h[0] > PROP.gap + 0.5) return false;
  }
  if (relax?.part) {
    // the nearest surface below, if it faces UP (a down-facing one below is another
    // overhang's underside, with air under it)
    let below = null;
    for (const h of surfaceHitsAt(tris, p[0], p[1])) if (h[0] < p[2] - 1 && (!below || h[0] > below[0])) below = h;
    if (below && below[1] > 0 && below[0] > PROP.gap + 0.5) {
      return !others.hitsBox([p[0] - w, p[1] - w, below[0], p[0] + w, p[1] + w, p[2]], skip);
    }
  }
  if (relax?.flange) return !others.hitsBox([p[0] - w, p[1] - w, FLANGE_TOP, p[0] + w, p[1] + w, p[2]], skip);
  const wf = footFor(p[2] - PROP.gap) + PROP.sideClear;
  return !others.hitsBox([p[0] - w, p[1] - w, PROP.baseH, p[0] + w, p[1] + w, p[2]], skip)
    && !others.hitsBox([p[0] - wf, p[1] - wf, 0, p[0] + wf, p[1] + wf, PROP.baseH + PROP.gap], skip);
}

/** The points of group g (indices into pts) within FILL.local in plan and FILL.localZ
 *  in height of its densest point (by a coarse grid: a group can be thousands of points). */
function localPatch(pts, g) {
  const L = FILL.local, cell = new Map();
  const key = (p) => `${Math.floor(p[0] / L)},${Math.floor(p[1] / L)},${Math.floor(p[2] / FILL.localZ)}`;
  for (const i of g) { const k = key(pts[i]); cell.set(k, (cell.get(k) ?? 0) + pts[i][3]); }
  let seed = g[0], best = -1;
  for (const i of g) { const w = cell.get(key(pts[i])); if (w > best) { best = w; seed = i; } }
  const s = pts[seed];
  return g.filter((i) => Math.hypot(pts[i][0] - s[0], pts[i][1] - s[1]) <= L && Math.abs(pts[i][2] - s[2]) <= FILL.localZ);
}

/** Is there leftover red within FILL.redNear of p (plan and height)? Gridded. */
function redGrid(pts) {
  const C = FILL.redNear, grid = new Map();
  const key = (i, j) => i * 100003 + j;
  for (const p of pts) {
    const k = key(Math.floor(p[0] / C), Math.floor(p[1] / C));
    let a = grid.get(k); if (!a) grid.set(k, (a = [])); a.push(p);
  }
  return (p) => {
    const gi = Math.floor(p[0] / C), gj = Math.floor(p[1] / C);
    for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
      for (const q of grid.get(key(gi + di, gj + dj)) || []) {
        if (Math.hypot(p[0] - q[0], p[1] - q[1]) <= C && Math.abs(p[2] - q[2]) <= C) return true;
      }
    }
    return false;
  };
}

/** [minX, minY, minZ, maxX, maxY, maxZ] of one triangle (three vertex entries). */
const triBox = (t, i) => [Math.min(t[i][0], t[i + 1][0], t[i + 2][0]), Math.min(t[i][1], t[i + 1][1], t[i + 2][1]),
  Math.min(t[i][2], t[i + 1][2], t[i + 2][2]), Math.max(t[i][0], t[i + 1][0], t[i + 2][0]),
  Math.max(t[i][1], t[i + 1][1], t[i + 2][1]), Math.max(t[i][2], t[i + 1][2], t[i + 2][2])];

const BOX_EDGE = 2.0;    // mm: largest support-triangle box boxGrid works with (see boxesOf)
export const FLANGE_TOP = PROP.baseH + 0.05;   // mm: the plate flange's band, a hair over its top

/**
 * fn(box) for pieces of triangle (a, b, c) no more than BOX_EDGE across: a long
 * wall's triangles are big and, on a diagonal wall, so are their boxes -- a box
 * over a whole quadrant of the plan read every line near it as a hit. Split at the
 * longest edge's midpoint (a sliver halves along its length, not into 4^n), at
 * most 16 deep.
 */
function boxesOf(a, b, c, fn, depth = 0) {
  const bx = triBox([a, b, c], 0);
  if (depth >= 16 || !(Math.max(bx[3] - bx[0], bx[4] - bx[1], bx[5] - bx[2]) > BOX_EDGE)) { fn(bx); return; }
  const d2 = (p, q) => (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2;
  const ab = d2(a, b), bc = d2(b, c), ca = d2(c, a);
  // rotate so the longest edge is (a, b)
  if (bc >= ab && bc >= ca) [a, b, c] = [b, c, a];
  else if (ca >= ab && ca >= bc) [a, b, c] = [c, a, b];
  const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
  boxesOf(a, m, c, fn, depth + 1);
  boxesOf(m, b, c, fn, depth + 1);
}

/** Every support triangle's box, gridded in plan AND height (a tall wall's boxes stack
 *  ~25 to a plan cell, and Auto's tines more: a plan-only grid made each check walk
 *  them all, ~0.3 s a wall on a 250k-face bust), so "does this new wall touch one" is cheap.
 *
 *  The boxes live in typed arrays, not one array object each: a Full build of a tall
 *  part (a 185 mm pot) makes ~55 million boxes across its grids, and as array objects
 *  with a tag and a stamp they ran out of a 4 GB heap (5.2 GB resident in a bigger heap;
 *  2.4 GB as typed arrays). Each box is six float64s (the same numbers, so every
 *  answer is the same), a tag index and a stamp; each cell holds box indices.
 *  `areas`: the user's Keep out areas (keepout.js), taken as full at every height. */
export function boxGrid(areas = null) {
  const C = 3, CZ = 3, grid = new Map();
  let stamp = 0;           // hits(): marks a stored box already gathered for this triangle
  // 13 bits a cell index (+-12 m at 3 mm); a collision past that only adds candidates
  const key = (i, j, k) => ((i + 4096) * 8192 + (j + 4096)) * 8192 + (k + 4096);
  const cellsOf = (b, pad, fn) => {
    for (let i = Math.floor((b[0] - pad) / C); i <= Math.floor((b[3] + pad) / C); i++) {
      for (let j = Math.floor((b[1] - pad) / C); j <= Math.floor((b[4] + pad) / C); j++) {
        for (let k = Math.floor((b[2] - pad) / CZ); k <= Math.floor((b[5] + pad) / CZ); k++) fn(key(i, j, k));
      }
    }
  };
  // box n: its six bounds at box[6n..6n+5], its tag at tags[tagOf[n]], its stamp at seenOf[n]
  let box = new Float64Array(6 * 1024), tagOf = new Int32Array(1024), seenOf = new Int32Array(1024), boxes = 0;
  const tags = [], tagIndex = new Map();
  const tagOfValue = (tag) => {
    let t = tagIndex.get(tag);
    if (t === undefined) { t = tags.length; tags.push(tag); tagIndex.set(tag, t); }
    return t;
  };
  const grow = (a, n) => { const g = new a.constructor(n); g.set(a); return g; };
  // a cell: { ids: Int32Array, n } -- its boxes' indices, in the order they went in
  const file = (k, n) => {
    let g = grid.get(k);
    if (!g) grid.set(k, (g = { ids: new Int32Array(4), n: 0 }));
    if (g.n === g.ids.length) g.ids = grow(g.ids, 2 * g.n);
    g.ids[g.n++] = n;
  };
  let tagNow = 0;          // add(): the tag index of the boxes it stores
  // one box in: its bounds, its tag, and its index in every cell it reaches (cellsOf, pad 0)
  const put = (b) => {
    if (boxes === tagOf.length) {
      box = grow(box, 12 * boxes); tagOf = grow(tagOf, 2 * boxes); seenOf = grow(seenOf, 2 * boxes);
    }
    const n = boxes++, o = 6 * n;
    box[o] = b[0]; box[o + 1] = b[1]; box[o + 2] = b[2]; box[o + 3] = b[3]; box[o + 4] = b[4]; box[o + 5] = b[5];
    tagOf[n] = tagNow;
    const i1 = Math.floor(b[3] / C), j1 = Math.floor(b[4] / C), k1 = Math.floor(b[5] / CZ);
    for (let i = Math.floor(b[0] / C); i <= i1; i++) {
      for (let j = Math.floor(b[1] / C); j <= j1; j++) {
        for (let k = Math.floor(b[2] / CZ); k <= k1; k++) file(key(i, j, k), n);
      }
    }
  };
  return {
    // `tag` marks whose triangles these are ({ fill, k }: fill wall k and its ribs; null:
    // Auto's), so a check can `skip(tag)` some -- a joined wall may meet another fill
    // wall, never Auto's; a tie meets its own two walls
    add(tris, tag = null) {
      tagNow = tagOfValue(tag);
      for (let i = 0; i + 2 < tris.length; i += 3) boxesOf(tris[i], tris[i + 1], tris[i + 2], put);
    },
    hitsBox(b, skip = null) {
      if (areas && boxInAreas(b[0], b[1], b[3], b[4], areas)) return true;
      let hit = false;
      cellsOf(b, 0, (k) => {
        if (hit) return;
        const g = grid.get(k);
        if (!g) return;
        for (let c = 0; c < g.n; c++) {
          const n = g.ids[c], o = 6 * n;
          if (skip && skip(tags[tagOf[n]])) continue;
          if (b[0] <= box[o + 3] && box[o] <= b[3] && b[1] <= box[o + 4] && box[o + 1] <= b[4] && b[2] <= box[o + 5] && box[o + 2] <= b[5]) { hit = true; return; }
        }
      });
      return hit;
    },
    // `shared`: two pieces that both start in the flange band, either one wholly
    // within it (top at or under FLANGE_TOP), are the second pass's joined base, not
    // a hit -- a base on the part, above the band, never is
    //
    // Per new triangle, the stored boxes near it are gathered ONCE: those within `pad`
    // of the whole triangle's box (each once, however many cells it sits in). A piece
    // of the triangle lies inside that box, so no box left out could touch a piece:
    // the answer is the same as testing every piece against every cell it reaches,
    // which on a Full build re-read the same crowded cells ~36 times per triangle
    // (Long walls rows: ~90% of the check's comparisons on the #50 Lissajous, profiled). A triangle
    // with nothing near is not split at all.
    hits(tris, pad, shared = false, skip = null) {
      if (areas && trisInAreas(tris, areas)) return true;
      // `near` (box indices) is refilled per triangle below, before `test` reads it
      let hit = false;
      const near = [];
      const test = (b) => {
        if (hit) return;
        for (const n of near) {
          const o = 6 * n;
          if (b[0] - pad <= box[o + 3] && box[o] <= b[3] + pad && b[1] - pad <= box[o + 4] && box[o + 1] <= b[4] + pad &&
              b[2] - pad <= box[o + 5] && box[o + 2] <= b[5] + pad && !(shared && Math.max(b[2], box[o + 2]) <= FLANGE_TOP && Math.min(b[5], box[o + 5]) <= FLANGE_TOP)) { hit = true; return; }
        }
      };
      // the new wall's triangles split the same way as the stored ones
      for (let i = 0; i + 2 < tris.length && !hit; i += 3) {
        const t = triBox(tris, i), seen = ++stamp;
        near.length = 0;
        cellsOf(t, pad, (k) => {
          const g = grid.get(k);
          if (!g) return;
          for (let c = 0; c < g.n; c++) {
            const n = g.ids[c], o = 6 * n;
            if (seenOf[n] === seen) continue;
            seenOf[n] = seen;
            if (skip && skip(tags[tagOf[n]])) continue;
            if (t[0] - pad <= box[o + 3] && box[o] <= t[3] + pad && t[1] - pad <= box[o + 4] && box[o + 1] <= t[4] + pad &&
                t[2] - pad <= box[o + 5] && box[o + 2] <= t[5] + pad) near.push(n);
          }
        });
        if (near.length) boxesOf(tris[i], tris[i + 1], tris[i + 2], test);
      }
      return hit;
    },
  };
}

/**
 * BRACES, last: every wall is placed first, exactly as without them -- ribs built as
 * the walls went in took the plate the next walls needed (Isaac: 12 walls -> 10, bare
 * red 71 -> 85 mm2). Then each wall that stands tall and short on the plate gets the
 * ribs that fit (prop/brace.js), clear of Auto's supports and of every other fill wall
 * and its ribs (its own wall excepted; joined flanges allowed, as for the walls).
 * Appends to `triangles`, adds each wall's ribs as a second triRange; returns the count.
 */
function braceFill(props, floors, triangles, tris, autoTris, shared = true, areas = null) {
  let autoGrid = null;
  const grids = props.map(() => null);
  const gridOf = (k) => {
    if (!grids[k]) {
      grids[k] = boxGrid();
      for (const [a, b] of props[k].triRanges) grids[k].add(triangles.slice(a, b));
    }
    return grids[k];
  };
  let n = 0;
  props.forEach((q, k) => {
    if (!floors[k]) return;
    const out = [];
    const clear = (t) => {
      if (!autoGrid) { autoGrid = boxGrid(areas); autoGrid.add(autoTris); }
      if (autoGrid.hits(t, PROP.sideClear, shared)) return false;
      for (let j = 0; j < props.length; j++) if (j !== k && gridOf(j).hits(t, PROP.sideClear, shared)) return false;
      return true;
    };
    const built = braceWall(q.line, (i) => floors[k][i], tris, 0, out, (t) => {
      if (!clear(t)) return false;
      gridOf(k).add(t);            // the next wall's ribs keep clear of these
      return true;
    });
    if (!built) return;
    const at = triangles.length;
    for (const t of out) triangles.push(t);
    q.triRanges.push([at, triangles.length]);
    q.braces = built;
    n += built;
  });
  return n;
}

/**
 * TIES, after the ribs: each fill wall standing tall on the plate is tied to its
 * nearest neighbours (prop/ties.js), closest pairs first, TIE.perWall each -- a
 * forest of thin walls becomes a frame. A tie keeps sideClear off every support but
 * its own two walls (Auto's, the other fill walls, their ribs and ties). Appends to
 * `triangles`; the struts join wall A's triRanges. Returns how many ties.
 */
function tieFill(props, floors, triangles, tris, others, shared = true) {
  // per wall: its plate stations as [x, y, zMax], zMax where its ties must stop
  const plate = props.map((q, k) => {
    if (!floors[k] || q.height < TIE.minHeight) return [];
    return q.line.map((p, i) => [p[0], p[1], Math.min(TIE.rise * (p[2] - PROP.gap), p[2] - PROP.gap - PROP.tipH - 1), floors[k][i]])
      .filter((p) => p[3] <= BRACE.onPlate);
  });
  const pairs = [];
  for (let k = 0; k < props.length; k++) for (let j = k + 1; j < props.length; j++) {
    let best = null;
    for (const a of plate[k]) for (const b of plate[j]) {
      const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (d >= TIE.minSpan && d <= TIE.maxSpan && (!best || d < best.d)) best = { d, a, b, k, j };
    }
    if (best) pairs.push(best);
  }
  pairs.sort((p, q) => p.d - q.d);
  const count = props.map(() => 0);
  let n = 0;
  for (const { a, b, k, j } of pairs) {
    if (count[k] >= TIE.perWall || count[j] >= TIE.perWall) continue;
    const out = [];
    if (!tieWalls(a, b, Math.min(a[2], b[2]), tris, 0, out)) continue;
    if (others.hits(out, PROP.sideClear, shared, (t) => t?.fill && (t.k === k || t.k === j))) continue;
    const at = triangles.length;
    for (const t of out) triangles.push(t);
    props[k].triRanges.push([at, triangles.length]);
    others.add(out, { fill: true, k });
    props[k].ties = (props[k].ties ?? 0) + 1;
    count[k]++; count[j]++;
    n++;
  }
  return n;
}

/**
 * The fill pass. `built` is Auto's result (fins with their contact lines, and
 * every support triangle in `triangles`). Returns the added walls:
 * { triangles, props, tines, unserved: { area, pts }, stats }.
 *
 * With Long walls (opts.longWalls, on unless false) it is built twice, with the rows
 * and without, and the rows are kept only if they leave no more red bare than the
 * patch lines alone: rows laid first can take the room a patch line needed (a wedge
 * at X40: 17 -> 47 mm2 bare), and every red face must get something. A tie keeps
 * the rows -- the walls a hand would draw. `stats.rowsLost` (mm2 more bare) says
 * when they lost.
 */
export function fillCoverage(topo, result, rot, opts, built) {
  // (no rows under the sparse slider: one wall per group is its own promise)
  if (opts.longWalls === false || (opts.coverage ?? 0.5) < FILL.sparseBelow) {
    return fillOnce(topo, result, rot, { ...opts, longWalls: false }, built);
  }
  // (each build holds its tines out of the tests' tine capture; the kept one's go back)
  const plainH = heldCapture(() => fillOnce(topo, result, rot, { ...opts, longWalls: false }, built));
  const plain = plainH.value;
  if (!(plain.unserved.area > 0)) return keepTines(plainH);    // nothing left for rows to win
  const rowsH = heldCapture(() => fillOnce(topo, result, rot, opts, built));
  const rows = rowsH.value;
  if (!rows.stats.rows || rows.unserved.area > plain.unserved.area + 1e-6) {
    plain.stats.rowsLost = rows.stats.rows ? rows.unserved.area - plain.unserved.area : 0;
    return keepTines(plainH);
  }
  return keepTines(rowsH);
}

/**
 * How much MUST red `built`'s walls leave bare, measured the way fillOnce measures
 * it (a point is held within fillReach of a wall top): { area, total } in mm2,
 * `total` being all the MUST red. No walls are placed. Auto's readout says it, so a
 * build that holds little doesn't read as done (fins.js sets built.bare).
 */
export function bareArea(topo, result, rot, opts, built, withPoints = false) {
  const tops = [];
  // (a sway brace's line is its foot on the plate, and it holds no red)
  for (const w of built.fins ?? []) if (w.kind !== 'sway') for (const p of w.line ?? []) tops.push(p);
  const near = reachOf(tops, fillReach(Math.max(0, Math.min(1, opts.coverage ?? 0.5))));
  const cls = classify(topo, result, rot);
  const sum = (pts) => pts.reduce((s, p) => s + p[3], 0);
  if (!withPoints) {
    const { area, total } = bareMeasure(topo, result, rot, opts, built);
    return { area, total };
  }
  const sourceFaces = withPoints ? [] : null;
  const all = leftoverPoints(topo, result, rot, () => false, cls, null, tops.length ? null : sourceFaces);
  const total = sum(all);
  const bare = tops.length ? leftoverPoints(topo, result, rot, near, cls, null, sourceFaces) : all;
  return { area: sum(bare), total, ...(withPoints ? { points: bare, sourceFaces,
    contacts: (built.fins ?? []).filter((w) => w.kind !== 'sway' && w.line?.length)
      .map((w) => ({ piece: String(w.id), points: w.line.map((p) => [...p]) })) } : {}) };
}

/**
 * Per region of result.regions, how much of its MUST red `built`'s walls hold:
 * [{ bare, total }] in mm2, a point held within fillReach of a wall top, as bareArea
 * measures it. Traced fins (fins.js) send the fill only to the regions they left
 * mostly bare.
 */
export function bareByRegion(topo, result, rot, opts, built) {
  const tops = [];
  for (const w of built.fins ?? []) if (w.kind !== 'sway') for (const p of w.line ?? []) tops.push(p);
  const near = reachOf(tops, fillReach(Math.max(0, Math.min(1, opts.coverage ?? 0.5))));
  const cls = classify(topo, result, rot);
  const out = result.regions.map(() => ({ bare: 0, total: 0 }));
  const regionOf = new Int32Array(topo.nFaces).fill(-1);
  result.regions.forEach((g, ri) => { for (const f of g.faces) regionOf[f] = ri; });
  // one pass: each merged point names its faces, and so its region
  const faces = [];
  leftoverPoints(topo, result, rot, () => false, cls, null, faces).forEach((p, k) => {
    let ri = -1; for (const f of faces[k]) if (regionOf[f] >= 0) { ri = regionOf[f]; break; }
    if (ri < 0) return;
    out[ri].total += p[3];
    if (!near(p[0], p[1], p[2])) out[ri].bare += p[3];
  });
  return out;
}

/**
 * Which of `regions` (indices into result.regions) the walls `added` hold, on top of
 * `built`'s: a region is held when they take FILL.minGain of its red off it -- the
 * gain the fill asks of a wall -- or all of it. Red as bareArea measures it. Full
 * coverage's `unserved` (fins.js) is Auto's bare regions less these.
 */
export function heldRegions(topo, result, rot, opts, built, added, regions) {
  const tops = (fins) => fins.filter((w) => w.kind !== 'sway').flatMap((w) => w.line ?? []);
  const R = fillReach(Math.max(0, Math.min(1, opts.coverage ?? 0.5)));
  const before = reachOf(tops(built.fins ?? []), R), after = reachOf([...tops(built.fins ?? []), ...tops(added)], R);
  const cls = classify(topo, result, rot);
  // (each region's own faces only, both reaches in one pass: walking the whole part twice
  // per region made this regions x faces)
  return regions.filter((ri) => {
    const faces = new Set(result.regions[ri]?.faces ?? []);
    const [left, right] = redLeft(topo, result, rot, cls, [...faces].sort((a, b) => a - b), [before, after]);
    return left > 0 && left - right >= Math.min(FILL.minGain, left);
  });
}

function fillOnce(topo, result, rot, opts, built) {
  const coverage = Math.max(0, Math.min(1, opts.coverage ?? 0.5));
  const R = fillReach(coverage);
  const oneEach = coverage < FILL.sparseBelow;
  const tops = [];
  for (const w of built.fins ?? []) for (const p of w.line ?? []) tops.push(p);
  const near = reachOf(tops, R);
  const nearIsland = reachOf(tops, FILL.islandReach);
  // an island start's point is held only from right under it (FILL.islandReach)
  const held = (p) => (p.length > 4 ? nearIsland : near)(p[0], p[1], p[2]);
  const cls = classify(topo, result, rot);
  const red = leftoverPoints(topo, result, rot, near, cls, opts.fillRegions ?? null);
  // (not under fillRegions: Auto's curved-walls fill is about the red a curve won)
  const isl = opts.fillRegions ? [] : islandPoints(opts.islands ?? [], nearIsland);
  const pts = red;
  // the order across each line direction, once for the red and once for the island starts
  let redLanes = null, islLanes = null;
  const lanesOf = (p) => (p.length > 4 ? (islLanes ??= laneOrder(isl)) : (redLanes ??= laneOrder(pts)));
  const triangles = [], props = [];
  const stats = { walls: 0, tries: 0, checks: 0, capped: false, refused: {}, startArea: red.reduce((s, p) => s + p[3], 0),
                  islands: startsIn(isl) };
  if (!red.length && !isl.length) return { triangles, props, tines: 0, unserved: { area: 0, pts: [], islands: 0, islandPts: [] }, stats };

  const tris = seatedPartTris(topo, rot, result.offset);
  // the model's length (opts.longWalls, on unless false: the Long walls box), for the rows
  const field = opts.longWalls !== false ? headingField(topo, result, rot) : null;
  const others = boxGrid(opts.areas);
  others.add(built.triangles ?? []);
  // Reserve the excluded cavity as well as excluding its roof as a target.
  // Otherwise removing its old wall opens a route for Full's fill candidates,
  // including walls aimed at a neighbouring overhang. This is collision-only;
  // it neither emits a support nor claims that any red area is held.
  others.add(result.excludedSupportVolumes ?? []);
  // Plate only (#218): no wall on the part -- never the retry that stands one there,
  // and every try refuses a station with part under it (stationClear's `plate`)
  const plateOnly = opts.plateOnly === true, strict = plateOnly ? { plate: true } : null;
  // Separate walls (#309, the resin default): no wall crosses another or joins its
  // flange -- resin cures crossing walls and shared bases into one block that won't
  // break apart. Never the flange or joined retries, and no flange band is shared.
  const apart = opts.separateWalls === true, shared = !apart;
  const drawOpts = { under: true, tines: opts.tines ?? true, tineDensity: opts.tineDensity, layerHeight: opts.layerHeight,
                     plateOnly, topo, rot, offset: result.offset, keepClear: result.excludedSupportVolumes };
  let tines = 0;
  const floors = [];               // each kept wall's bottom z per station (drawnWall), for the braces
  const dead = new Set();          // points no line could serve
  const bare = (p) => !dead.has(p) && !held(p);
  let past = 0;                    // the island pass's budget past the caps (FILL.islandWalls)
  // Stop on a live build (fins/progress.js stopOpts): the walls shown, no more
  const stopAt = opts.fillStopAt ?? Infinity;
  let checkLimit = FILL.maxChecks;
  const full = () => stats.walls >= stopAt || stats.walls >= FILL.maxWalls + past
    || stats.tries >= FILL.maxTries + 3 * past || stats.checks >= checkLimit + 50 * past;
  // the live reporter (fins/progress.js), on a Full build in the Worker: reads nothing back
  const reporter = opts.progress?.fillRun() ?? null;
  const CAP = 'cap';               // wallFor stopped on a cap: give up on nothing
  // a built wall goes in: its triangles, its tops into the reach set, its record
  const keep = (r, joined = false) => {
    const at = triangles.length;
    for (const t of r.tris) triangles.push(t);
    restoreTines(r);               // the capture holds kept walls' tines only (fins/heldtines.js)
    others.add(r.tris, { fill: true, k: props.length });
    for (const p of r.top) { near.add(p); nearIsland.add(p); }
    props.push({ line: r.top, triRanges: [[at, triangles.length]], height: r.height, span: r.length,
                 tines: r.tines ?? 0, seatingSkipped: r.seatingSkipped ?? 0, anchorsSkipped: r.anchorsSkipped ?? 0, partAttached: !!r.partAttached, squat: !!r.squat, fill: true,
                 joined: joined || undefined });
    if (joined) stats.joined = (stats.joined ?? 0) + 1;
    floors.push(r.floors ?? null);
    tines += r.tines ?? 0;
    stats.walls++;
    reporter?.wall(r.tris);
  };

  // One wall for group `g` of `live`: the first candidate (bridged lines first, then
  // the same directions without crossing gaps) that builds, keeps off every support
  // and holds new red. Added in place: true; on a cap, CAP; otherwise the indices the
  // best line was aiming at, so only that red is given up on and the rest of the group
  // gets a try.
  const wallFor = (live, g, local = false) => {
    const redAt = redGrid(g.map((i) => live[i]));
    let aims = null, builds = 0, partOk = local && !plateOnly, flangeOk = local && !apart, joinOk = local && !apart;
    // the first of `cands` that builds, keeps off every support and holds new red:
    // true; CAP; aims (this group's tries are used up); or null (none built)
    const tried = new Set();
    const tryLines = (cands) => {
      for (const c0 of cands) {
        if (full()) return CAP;
        aims ??= c0.aims;
        // Different gap allowances and the narrow-band search can generate the
        // same line. Only retry it if the station clearance policy has changed.
        const key = `${c0.a.join(',')}:${c0.b.join(',')}:${partOk}:${flangeOk}:${joinOk}`;
        if (tried.has(key)) continue;
        tried.add(key);
        stats.checks++;
        reporter?.tick(stats);
        let quick = underStretch(c0, tris, redAt, others, strict, local);
        let c = quick && settledStretch(quick, tris, redAt, others, strict, local);
        // ...and relaxed (stationClear): standing on the part where there is part under
        // it (a chin over the chest, its plate below taken), its flange joining the
        // flanges on the plate. Tried second, each only until a wall it let through
        // builds into a support (the knuckle's mixed lines did, build after build)
        let relaxed = false;
        if (!c && (partOk || flangeOk)) {
          if (full()) return CAP;
          stats.checks++;
          const relax = { part: partOk, flange: flangeOk, plate: plateOnly };
          quick = underStretch(c0, tris, redAt, others, relax, local);
          c = quick && settledStretch(quick, tris, redAt, others, relax, local);
          relaxed = !!c;
        }
        // ...and last, JOINED: crossing or meeting another fill wall (never Auto's or
        // the part), until one it lets through builds into Auto's
        let joined = false;
        if (!c && joinOk) {
          if (full()) return CAP;
          stats.checks++;
          const relax = { part: partOk, flange: true, join: true, plate: plateOnly };
          quick = underStretch(c0, tris, redAt, others, relax, local);
          c = quick && settledStretch(quick, tris, redAt, others, relax, local);
          joined = !!c;
        }
        if (!c) { stats.refused['no underside to follow'] = (stats.refused['no underside to follow'] ?? 0) + 1; continue; }
        if (opts.stocky && !relaxed) {
          const candLen = Math.hypot(c.b[0] - c.a[0], c.b[1] - c.a[1]);
          const candHi = Math.max(c.a[2], c.b[2]) - PROP.gap;
          if (candLen < PROP.minSpan && candHi > PROP.maxShortAspect * candLen) {
            const ceil = Math.min(c.a[2], c.b[2]) - 1;
            const mx = (c.a[0] + c.b[0]) / 2, my = (c.a[1] + c.b[1]) / 2;
            const hasFloor = surfaceHitsAt(tris, mx, my).some(([z]) => z < ceil && z > PROP.gap + 0.5);
            if (!hasFloor) { stats.refused.toothpick = (stats.refused.toothpick ?? 0) + 1; continue; }
          }
        }
        // a group whose lines keep passing the checks but won't build (part under it,
        // no headroom) stops here: each drawnWall is ~0.2 s on a 250k-face part
        if (builds++ >= FILL.groupTries) return aims;
        // (more than one when a body would run inside the part: fins/stepsplit.js)
        const built = wallsAcrossCuts(c.a, c.b, tris, drawOpts);
        stats.tries += built.tries;
        builds += built.tries - 1;     // a parted line's extra builds use this group's budget too
        if (built.parted) stats.parted = (stats.parted ?? 0) + built.parted;
        const results = built.walls.length ? built.walls : [built.refused];
        let kept = false;
        for (const r of results) {
          if (kept && full()) break;
          // Candidates aimed at neighbouring MUST faces may cross an exempt roof.
          // An intentional exclusion is neither a failed build nor unserved red.
          if (r.ok && touchesSmallHole(result, r.top)) continue;
          const why = !r.ok ? r.reason.split(' — ')[0].split(' -- ')[0]
            : opts.stocky && toothpick(r) ? 'toothpick'
            : opts.swayKeepOut && inKeepOut(r, opts.swayKeepOut) ? 'a sway brace stands there'
            : others.hits(r.tris, PROP.sideClear, local && shared, joined ? isFill : null) ? 'touches a support' : null;
          if (why) {
            stats.refused[why] = (stats.refused[why] ?? 0) + 1;
            // (the relaxation that let it through: on the part, on the plate, or joined)
            if (joined && why === 'touches a support') joinOk = false;
            else if (relaxed && why === 'touches a support') { if (r.partAttached) partOk = false; else flangeOk = false; }
            continue;
          }
          const reach = reachOf(r.top, R), reachIsland = reachOf(r.top, FILL.islandReach);
          let gain = 0;
          for (const i of g) {
            const p = live[i];
            if ((p.length > 4 ? reachIsland : reach)(p[0], p[1], p[2])) gain += p[3];
          }
          if (gain < FILL.minGain) { stats.refused['holds no new red'] = (stats.refused['holds no new red'] ?? 0) + 1; continue; }
          keep(r, joined);
          kept = true;
        }
        if (!kept) continue;
        return true;
      }
      return null;
    };
    // a group of island starts alone: lines over them, not R beside them
    const lineR = (ix) => (ix.every((i) => live[i].length > 4) ? FILL.islandReach : R);
    if (!local) {
      for (const bridge of [FILL.bridge, 2 * FILL.sample]) {
        const r = tryLines(candidateLines(live, g, lineR(g), bridge, lanesOf(live[g[0]])));
        if (r !== null) return r;
      }
      return aims ?? g;
    }
    // LOCAL (the second pass): patch by patch, densest red first -- lines over just
    // that patch, narrow ones too, standing on the part where there is part under
    // them. A patch none builds on is given up on here, and the next gets its turn.
    let rest = g;
    while (rest.length) {
      const sub = localPatch(live, rest);
      builds = 0;
      tried.clear();
      partOk = !plateOnly;
      flangeOk = joinOk = !apart;
      // (one bridge: a patch is at most 2 x FILL.local across)
      const r = tryLines(candidateLines(live, sub, lineR(sub), FILL.bridge, lanesOf(live[sub[0]]), true));
      if (r === true || r === CAP) return r;
      for (const i of sub) dead.add(live[i]);
      const gone = new Set(sub);
      rest = rest.filter((i) => !gone.has(i));
    }
    return aims ?? g;
  };
  const heaviest = (live) => groupsOf(live).map((g) => ({ g, w: g.reduce((s, i) => s + live[i][3], 0) }))
    .sort((p, q) => q.w - p.w).map((x) => x.g);

  if (oneEach) {
    // sparse: each group of the red Auto left gets ONE wall, against what is still bare
    for (const g0 of heaviest(pts)) {
      if (full()) break;
      // tries until it gets its wall: a failed line gives up only the red it aimed at
      for (;;) {
        const live = g0.map((i) => pts[i]).filter(bare);
        if (!live.length || full()) break;
        const r = wallFor(live, live.map((_, i) => i));
        if (r === true || r === CAP) break;
        for (const i of r) dead.add(live[i]);
      }
    }
  } else {
    // ROWS first (opts.longWalls): long walls along the model's length (fins/rows.js);
    // the patch lines below take what they leave
    if (field && red.length) {
      // one heading for every row: the length at the bare red's centroid (none: x)
      let w = 0, x = 0, y = 0;
      for (const p of red) { w += p[3]; x += p[0] * p[3]; y += p[1] * p[3]; }
      // (the red only: a row is along the model's length, an island start is a point)
      const r = rowWalls({ pts: red, heading: field(x / w, y / w) ?? 0, R, tris, drawOpts, minGain: FILL.minGain,
        fits: (t) => !touchesSmallHole(result, t.top) && !others.hits(t.tris, PROP.sideClear, shared), keep: (t) => keep(t),
        room: () => stats.walls < FILL.maxWalls, nFaces: topo.nFaces,
        blocked: opts.areas ? (t) => trisInAreas(t.tris, opts.areas) : undefined });
      stats.rows = r.walls;
      stats.rowBuilds = r.builds;
    }
    // Reserve part of the line-check budget for local attempts: a fragmented
    // overhang can exhaust the broad search on long candidates that miss the part.
    checkLimit = Math.ceil(FILL.maxChecks / 2);
    // until every point is within reach: a wall under the heaviest bare group, regroup, again
    while (!full()) {
      const live = pts.filter(bare);
      if (!live.length) break;
      const g = heaviest(live)[0];
      const r = wallFor(live, g);
      if (r === CAP) break;
      if (r !== true) for (const i of r) dead.add(live[i]);
    }
    // ...then, with what the caps leave, the red still bare again, patch by patch
    // (wallFor's LOCAL): an upright figure's groups are a hem, both arms and the
    // hands at one height, and every line across all that met the first wall
    // Restore the full line-check allowance. The places broad searches could not
    // reach get another chance with shorter lines and relaxed floor placement.
    checkLimit = FILL.maxChecks;
    if (!full()) dead.clear();
    while (!full()) {
      const live = pts.filter(bare);
      if (!live.length) break;
      const r = wallFor(live, heaviest(live)[0], true);
      if (r === CAP) break;
      if (r !== true) for (const i of r) dead.add(live[i]);
    }
  }
  // stopped: the Stop cut off red a wall might still have reached (the run was not done)
  stats.stopped = (stats.walls >= stopAt && (pts.some((p) => !held(p) && !dead.has(p))
    || isl.some((p) => !held(p) && !dead.has(p)))) || undefined;
  stats.capped = !stats.stopped && full() && pts.some((p) => !held(p) && !dead.has(p));
  // the red's bare as it stands now, before the island walls (which hold some too):
  // what fillCoverage's rows-or-not pick reads, so that pick stays main's
  const leftRed = red.filter((p) => !held(p));
  // ISLAND STARTS, last (see the header): lines over each group, then patch by patch
  if (isl.length) {
    past = FILL.islandWalls;
    for (const local of [false, true]) {
      for (const p of isl) dead.delete(p);
      while (!full()) {
        const live = isl.filter(bare);
        if (!live.length) break;
        const r = wallFor(live, heaviest(live)[0], local);
        if (r === CAP) break;
        if (r !== true) for (const i of r) dead.add(live[i]);
      }
    }
    // stopped on its budget with a start still untried: the card says so
    // (a Stop during this pass, with a start still untried, is a stop, not the budget)
    if (stats.walls >= stopAt && isl.some((p) => !held(p) && !dead.has(p))) stats.stopped = true;
    stats.islandsCapped = !stats.stopped && full() && isl.some((p) => !held(p) && !dead.has(p));
  }
  stats.ribs = braceFill(props, floors, triangles, tris, built.triangles ?? [], shared, opts.areas);
  props.forEach((q, k) => { for (const [a, b] of q.triRanges.slice(1)) others.add(triangles.slice(a, b), { fill: true, k }); });
  stats.ties = tieFill(props, floors, triangles, tris, others, shared);
  const leftIsl = isl.filter((p) => !held(p));
  return { triangles, props, tines,
           unserved: { area: leftRed.reduce((s, p) => s + p[3], 0), pts: leftRed.map((p) => [p[0], p[1], p[2]]),
                       islands: startsIn(leftIsl), islandPts: leftIsl.map((p) => [p[0], p[1], p[2]]) }, stats };
}
