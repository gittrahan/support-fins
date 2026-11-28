/**
 * Downward counterbores, bridged in steps (GitHub #504).
 *
 * A counterbore opening downward -- a recess in the part's underside narrowing
 * into a screw hole -- leaves a level ring in mid-air: its ceiling. A slicer
 * starts the ring as a loop around the hole with nothing under it, and it sags
 * (the calibration coupon's column 0). The stepped bridging trick prints it flat
 * with nothing to clean up (column S, "flat as can be", Matthew 2026-11-28):
 *
 *   layer 1 above the ceiling  a slot as wide as the screw hole across the whole
 *                              recess: the plastic either side of it prints as
 *                              two bridges, wall to wall, along the slot
 *   layer 2                    a rectangle round the hole: bridged across the slot,
 *                              onto those two
 *   layer 3 on                 the hole as modelled
 *
 * So the cut removes plastic and adds none: the slot (one layer deep) and the
 * rectangle's corners. The screw head seats on the bridges.
 *
 * Which faces are a ceiling depends on the pose, so this runs per build, in the
 * seated frame (analyze's: rot, then result.offset), and hands back the cutters
 * in the part's own frame for cut.js to subtract.
 *
 * A ring qualifies when it is one level patch facing straight down, clear of
 * the plate, with exactly two boundary loops: an outer one whose walls go DOWN
 * (the recess) and an inner one whose walls go UP (the hole), at least the two
 * stepped layers, and the ring at least MIN_RING wide. A shelf's underside with a hole in it has outer walls going
 * up and is left alone; so is a ring with a second hole, or an open edge.
 */
import { analyze, BED_EPS, buildTopology, DEFAULT_THRESHOLD } from './overhangs.js';
import { cutNegatives, manifold } from './cut.js';

const FLAT = -0.9998;     // normal z: within ~1 deg of straight down
const LEVEL = 0.01;       // mm; one patch is one height
const SIDE = 0.05;        // mm; a loop's wall must leave the ceiling by this much
const DIRS = 12;          // slot directions tried (every 15 deg)
const TIE = 0.05;         // mm; a round recess's facets don't pick the slot's direction: x wins ties
const MIN_RING = 1.0;     // mm; a narrower lip barely sags (the Voron filter housing's 0.55 mm step): left as modelled

/** Layer boundaries in the seated frame: `levels` as given, else a uniform grid. */
function boundaryAbove(z, { levels, layerHeight = 0.2 }) {
  // the top of the lowest layer whose middle is above z: the first layer printed
  // over the ceiling
  if (levels?.length > 1) {
    for (let i = 1; i < levels.length; i++) if ((levels[i - 1] + levels[i]) / 2 > z + 1e-6) return levels[i];
    const n = levels.length, h = levels[n - 1] - levels[n - 2];
    // past the list the top layer's height repeats; the same nudge as the uniform grid,
    // so a ceiling on a layer's middle snaps the same way every time
    return levels[n - 1] + Math.max(1, Math.floor((z + 1e-6 - levels[n - 1]) / h + 0.5) + 1) * h;
  }
  return (Math.floor((z + 1e-6) / layerHeight + 0.5) + 1) * layerHeight;
}
const layerAfter = (t, opts) => boundaryAbove(t + 1e-6, opts);

function shoelace(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i], [x1, y1] = pts[(i + 1) % pts.length];
    a += x0 * y1 - x1 * y0;
  }
  return a / 2;
}

function inside([x, y], poly) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

/** Face -> neighbour faces, CSR, from buildTopology's adjacency pairs; cached. */
function adjacency(topo) {
  if (topo._faceAdj) return topo._faceAdj;
  const { nFaces, adjA, adjB } = topo;
  const start = new Int32Array(nFaces + 1);
  for (let e = 0; e < adjA.length; e++) { start[adjA[e] + 1]++; start[adjB[e] + 1]++; }
  for (let f = 0; f < nFaces; f++) start[f + 1] += start[f];
  const list = new Int32Array(start[nFaces]), at = start.slice(0, nFaces);
  for (let e = 0; e < adjA.length; e++) { list[at[adjA[e]]++] = adjB[e]; list[at[adjB[e]]++] = adjA[e]; }
  return (topo._faceAdj = { start, list });
}

/**
 * The downward counterbores of the part as posed.
 * @param topo   buildTopology's (pos, nrm, vid, nFaces)
 * @param result analyze's for this pose (its offset seats the part)
 * @param rot    column-major 3x3, as analyze
 * @param opts   { levels } or { layerHeight }: the print's layer grid
 * @returns [{ z, t1, t2, dir: [dx, dy], outer: [[x, y]...], inner: {d0, d1, n0, n1}, faces }]
 *          in the seated frame: the ceiling's height, the tops of the slot and
 *          rectangle layers, the slot's direction, the recess outline, the hole's
 *          extent along and across the slot, and the ceiling's faces
 */
export function findCounterbores(topo, result, rot, opts = {}) {
  const { pos, nrm, vid, nFaces } = topo;
  const off = result.offset;
  // seated z of corner c (face*3 + k), from the positions: no per-vertex pass
  const cz = (c) => rot[2] * pos[c * 3] + rot[5] * pos[c * 3 + 1] + rot[8] * pos[c * 3 + 2] + off.z;
  const zMin = (f) => Math.min(cz(f * 3), cz(f * 3 + 1), cz(f * 3 + 2));
  const zMax = (f) => Math.max(cz(f * 3), cz(f * 3 + 1), cz(f * 3 + 2));
  const zOf = (f) => (cz(f * 3) + cz(f * 3 + 1) + cz(f * 3 + 2)) / 3;
  const nz = (f) => rot[2] * nrm[f * 3] + rot[5] * nrm[f * 3 + 1] + rot[8] * nrm[f * 3 + 2];

  // a ceiling candidate is rare: one cheap pass, and out if there is none
  const flat = new Uint8Array(nFaces);
  let any = false;
  for (let f = 0; f < nFaces; f++) if (nz(f) < FLAT && zMin(f) > BED_EPS) { flat[f] = 1; any = true; }
  if (!any) return [];

  // the face across edge a-b of f, from the topology's face adjacency (CSR, cached
  // on the topology: it never changes with the pose)
  const adj = adjacency(topo);
  const across = (f, a, b) => {
    for (let i = adj.start[f]; i < adj.start[f + 1]; i++) {
      const g = adj.list[i], v0 = vid[g * 3], v1 = vid[g * 3 + 1], v2 = vid[g * 3 + 2];
      if ((v0 === a || v1 === a || v2 === a) && (v0 === b || v1 === b || v2 === b)) return g;
    }
    return undefined;
  };
  const edges = (f) => [0, 1, 2].map((k) => [vid[f * 3 + k], vid[f * 3 + (k + 1) % 3], f * 3 + k]);

  const seen = new Uint8Array(nFaces);
  const found = [];
  for (let s = 0; s < nFaces; s++) {
    if (!flat[s] || seen[s]) continue;
    // one level patch
    const z = zOf(s), faces = [], stack = [s];
    seen[s] = 1;
    while (stack.length) {
      const f = stack.pop();
      faces.push(f);
      for (const [a, b] of edges(f)) {
        const g = across(f, a, b);
        if (g !== undefined && flat[g] && !seen[g] && Math.abs(zOf(g) - z) < LEVEL) { seen[g] = 1; stack.push(g); }
      }
    }
    const c = ringOf(faces, z);
    if (c) found.push(c);
  }
  return found;

  function ringOf(faces, z) {
    const mine = new Set(faces);
    const next = new Map();         // boundary vertex a -> { b, wall: the face across, corner }
    for (const f of faces) {
      for (const [a, b, corner] of edges(f)) {
        const g = across(f, a, b);
        if (g === undefined) return null;          // an open edge: not a solid here
        if (mine.has(g)) continue;
        if (next.has(a)) return null;              // a pinched loop
        next.set(a, { b, wall: g, corner });
      }
    }
    const loops = [];
    const left = new Set(next.keys());
    while (left.size) {
      const start = left.values().next().value, loop = [];
      let v = start;
      do {
        if (!left.delete(v)) return null;
        loop.push(next.get(v));
        v = next.get(v).b;
      } while (v !== start && next.has(v));
      if (v !== start) return null;
      loops.push(loop);
      if (loops.length > 2) return null;
    }
    if (loops.length !== 2) return null;
    const plan = (loop) => loop.map(({ corner: c }) => {
      const x = pos[c * 3], y = pos[c * 3 + 1], zz = pos[c * 3 + 2];
      return [rot[0] * x + rot[3] * y + rot[6] * zz + off.x, rot[1] * x + rot[4] * y + rot[7] * zz + off.y];
    });
    let [outer, inner] = loops.map(plan);
    let [lo, li] = loops;
    if (Math.abs(shoelace(outer)) < Math.abs(shoelace(inner))) { [outer, inner] = [inner, outer]; [lo, li] = [li, lo]; }
    if (!inside(inner[0], outer)) return null;

    // the walls: the recess's go down from the outer loop, the hole's up from the inner
    for (const { wall: g } of lo) {
      if (!(zMin(g) < z - SIDE) || zMax(g) > z + SIDE) return null;
    }
    // the hole must rise past both stepped layers: climb its near-vertical faces
    const t1 = boundaryAbove(z, opts), t2 = layerAfter(t1, opts);
    let top = -Infinity;
    const climb = [], been = new Set();
    for (const { wall: g } of li) {
      if (zMin(g) < z - SIDE || !(zMax(g) > z + SIDE)) return null;
      if (!been.has(g)) { been.add(g); climb.push(g); }
    }
    while (climb.length && top < t2) {
      const f = climb.pop();
      top = Math.max(top, zMax(f));
      for (let i = adj.start[f]; i < adj.start[f + 1]; i++) {
        const g = adj.list[i];
        if (!been.has(g) && Math.abs(nz(g)) < 0.2 && zMin(g) >= z - SIDE) { been.add(g); climb.push(g); }
      }
    }
    if (top < t2 - 1e-6) return null;

    // the slot runs where the recess is narrowest: the shortest bridges
    let best = null;
    for (let k = 0; k < DIRS; k++) {
      const a = (k * Math.PI) / DIRS, dx = Math.cos(a), dy = Math.sin(a);
      let lo_ = Infinity, hi = -Infinity;
      for (const [x, y] of outer) { const t = x * dx + y * dy; lo_ = Math.min(lo_, t); hi = Math.max(hi, t); }
      if (!best || hi - lo_ < best.span - TIE) best = { span: hi - lo_, dir: [dx, dy] };
    }
    const [dx, dy] = best.dir;
    let d0 = Infinity, d1 = -Infinity, n0 = Infinity, n1 = -Infinity;
    for (const [x, y] of inner) {
      const d = x * dx + y * dy, n = -x * dy + y * dx;
      d0 = Math.min(d0, d); d1 = Math.max(d1, d); n0 = Math.min(n0, n); n1 = Math.max(n1, n);
    }
    // the ring's narrowest side, measured along the slot and across it
    let o0 = Infinity, o1 = -Infinity, p0 = Infinity, p1 = -Infinity;
    for (const [x, y] of outer) {
      const d = x * dx + y * dy, n = -x * dy + y * dx;
      o0 = Math.min(o0, d); o1 = Math.max(o1, d); p0 = Math.min(p0, n); p1 = Math.max(p1, n);
    }
    if (Math.min(d0 - o0, o1 - d1, n0 - p0, p1 - n1) < MIN_RING) return null;
    return { z, t1, t2, dir: best.dir, outer, inner: { d0, d1, n0, n1 }, faces };
  }
}

/**
 * The cutters for these counterbores, as triangle soups in the part's own frame
 * (cut.js's negative parts): per counterbore the slot (the hole's width across
 * the slot direction, the recess's length along it, ceiling to t1) and the
 * rectangle round the hole (t1 to t2), both kept inside the recess outline.
 * @param w Manifold's module (cut.js manifold())
 */
export function cutters(w, bores, rot, offset) {
  const M = w.Manifold;
  // seated -> part frame: p = R^T (s - offset); Manifold takes a column-major 4x4
  const R = (r, c) => rot[c * 3 + r];
  const t = [0, 1, 2].map((r) => -(R(0, r) * offset.x + R(1, r) * offset.y + R(2, r) * offset.z));
  const toPart = [R(0, 0), R(0, 1), R(0, 2), 0, R(1, 0), R(1, 1), R(1, 2), 0, R(2, 0), R(2, 1), R(2, 2), 0, t[0], t[1], t[2], 1];
  const out = [];
  for (const b of bores) {
    const [dx, dy] = b.dir;
    const { d0, d1, n0, n1 } = b.inner;
    const ring = Math.abs(shoelace(b.outer)) > 0 ? b.outer : [...b.outer].reverse();
    const ccw = shoelace(ring) > 0 ? ring : [...ring].reverse();
    const prism = (z0, z1) => M.extrude([ccw], z1 - z0).translate([0, 0, z0]);
    // a rectangle d in [a0, a1] along the slot, n in [b0, b1] across it
    const rect = (a0, a1, b0, b1, z0, z1) => M.extrude([[
      [a0 * dx - b0 * dy, a0 * dy + b0 * dx], [a1 * dx - b0 * dy, a1 * dy + b0 * dx],
      [a1 * dx - b1 * dy, a1 * dy + b1 * dx], [a0 * dx - b1 * dy, a0 * dy + b1 * dx]]], z1 - z0).translate([0, 0, z0]);
    const big = 1e4;
    const owned = [];
    const keep = (m) => { owned.push(m); return m; };
    try {
      const below = 0.02;   // into the recess, so the cut opens cleanly from the ceiling
      const slot = keep(keep(prism(b.z - below, b.t1)).intersect(keep(rect(-big, big, n0, n1, b.z - below, b.t1))));
      const box = keep(keep(prism(b.t1 - below, b.t2)).intersect(keep(rect(d0, d1, n0, n1, b.t1 - below, b.t2))));
      const tool = keep(keep(slot.add(box)).transform(toPart));
      const mesh = tool.getMesh();
      const { vertProperties: vp, triVerts: tv, numProp: np } = mesh;
      const positions = new Float32Array(tv.length * 3);
      for (let i = 0; i < tv.length; i++) {
        positions[i * 3] = vp[tv[i] * np]; positions[i * 3 + 1] = vp[tv[i] * np + 1]; positions[i * 3 + 2] = vp[tv[i] * np + 2];
      }
      out.push({ kind: 'negative', positions });
    } finally {
      for (const m of owned) m.delete();
    }
  }
  return out;
}

/**
 * The cut part's bridged faces, as a mask for its topology (topo.bridged, which
 * analyze skips): after the cut the ceiling, the slot's roof and the rectangle's
 * corners are level faces inside the recess outline at those three heights, and
 * every one is a bridge the
 * trick prints -- not an overhang to fin, nor to count as bare. For the pose it was
 * cut in: a new pose is a new cut, from the uncut part.
 * @param topo the CUT part's topology; `bores` from findCounterbores on the uncut
 *             part (the cut leaves the part's bounds, so its seat, unchanged)
 */
export function bridgedMask(topo, rot, offset, bores) {
  const { pos, nFaces, nrm } = topo;
  const mask = new Uint8Array(nFaces);
  for (let f = 0; f < nFaces; f++) {
    // level faces only (a chamfer at the hole's edge is a real overhang, and stays one)
    if (rot[2] * nrm[f * 3] + rot[5] * nrm[f * 3 + 1] + rot[8] * nrm[f * 3 + 2] > -0.99) continue;
    let x = 0, y = 0, z = 0;
    for (let k = 0; k < 3; k++) {
      const p = (f * 3 + k) * 3, px = pos[p], py = pos[p + 1], pz = pos[p + 2];
      x += rot[0] * px + rot[3] * py + rot[6] * pz;
      y += rot[1] * px + rot[4] * py + rot[7] * pz;
      z += rot[2] * px + rot[5] * py + rot[8] * pz;
    }
    x = x / 3 + offset.x; y = y / 3 + offset.y; z = z / 3 + offset.z;
    // at the ceiling, the slot's roof or the rectangle's: the trick's three bridge heights
    if (bores.some((b) => [b.z, b.t1, b.t2].some((h) => Math.abs(z - h) < LEVEL) && inside([x, y], b.outer))) mask[f] = 1;
  }
  return mask;
}

/**
 * The whole step, for a host: find the part's downward counterbores as posed, cut
 * the steps, and hand back the cut part with its topology (bridged faces masked)
 * and analysis -- or null when there is nothing to step or the cut can't be made
 * (an open mesh: cut.js says why, and the part is built as modelled).
 * @param obj  { positions, colors? } in the part's own frame
 * @param opts { threshold, levels } or { threshold, layerHeight }
 * @returns { positions, colors, topology, result, bores, cutters } (cutters: the
 *          negative parts subtracted, in the part's frame)
 */
export async function stepCounterbores(obj, topo, result, rot, opts = {}) {
  const bores = findCounterbores(topo, result, rot, opts);
  if (!bores.length) return null;
  const w = await manifold();
  const extras = cutters(w, bores, rot, result.offset);
  const cut = await cutNegatives({ positions: obj.positions, colors: obj.colors ?? null, extras });
  if (cut.why || !cut.cut) return null;
  const topology = buildTopology({ getAttribute: (k) => (k === 'position' ? { array: cut.positions } : null) });
  topology.bridged = bridgedMask(topology, rot, result.offset, bores);
  return { positions: cut.positions, colors: cut.colors, topology,
    result: analyze(topology, opts.threshold ?? DEFAULT_THRESHOLD, rot), bores, cutters: extras };
}
