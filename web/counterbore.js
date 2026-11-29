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
 * seated frame (analyze's: rot, then result.offset). This module only finds them
 * and shapes the steps, with no boolean library, so the plugins can bundle it; the
 * site's cut, with Manifold, is web/counterbore-cut.js.
 *
 * A ring qualifies when it is one level patch facing straight down, clear of
 * the plate, with exactly two boundary loops: an outer one whose walls go DOWN
 * (the recess) and an inner one whose walls go UP (the hole), at least the two
 * stepped layers, and the ring at least MIN_RING wide. A shelf's underside with a hole in it has outer walls going
 * up and is left alone; so is a ring with a second hole, or an open edge.
 */
import { BED_EPS } from './overhangs.js';

const FLAT = -0.9998;     // normal z: within ~1 deg of straight down
const LEVEL = 0.01;       // mm; one patch is one height
const SIDE = 0.05;        // mm; a loop's wall must leave the ceiling by this much
const DIRS = 12;          // slot directions tried (every 15 deg)
const TIE = 0.05;         // mm; a round recess's facets don't pick the slot's direction: x wins ties
const MIN_RING = 1.0;     // mm; a narrower lip barely sags (the Voron filter housing's 0.55 mm step): left as modelled

/**
 * Layer boundaries in the seated frame: `levels` as given, else a uniform grid.
 * A ceiling exactly on a layer's middle, where a slicer cuts that layer, is where
 * slicers differ (measured 2026-11-29 on a ceiling at 5.1 mm with 0.2 mm layers):
 * PrusaSlicer leaves that layer empty over the recess -- the ceiling's layer is the
 * next one -- and CuraEngine prints it solid. `ceilingOnMiddle` says which: 'empty'
 * (the default: PrusaSlicer, and Orca and Bambu Studio with it) or 'solid' (Cura).
 */
function boundaryAbove(z, { levels, layerHeight = 0.2, ceilingOnMiddle = 'empty' }) {
  // the top of the lowest layer printed over the ceiling: its middle above z, or on it
  // for a slicer that prints that layer
  const e = ceilingOnMiddle === 'solid' ? -1e-6 : 1e-6;
  if (levels?.length > 1) {
    for (let i = 1; i < levels.length; i++) if ((levels[i - 1] + levels[i]) / 2 > z + e) return levels[i];
    const n = levels.length, h = levels[n - 1] - levels[n - 2];
    // past the list the top layer's height repeats; the same nudge as the uniform grid,
    // so a ceiling on a layer's middle snaps the same way every time
    return levels[n - 1] + Math.max(1, Math.floor((z + e - levels[n - 1]) / h + 0.5) + 1) * h;
  }
  return (Math.floor((z + e) / layerHeight + 0.5) + 1) * layerHeight;
}
// the layer after the one whose top is t: its middle is above t in either convention
const layerAfter = (t, opts) => boundaryAbove(t + 2e-6, opts);

export function shoelace(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i], [x1, y1] = pts[(i + 1) % pts.length];
    a += x0 * y1 - x1 * y0;
  }
  return a / 2;
}

export function inside([x, y], poly) {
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
 * @param opts   { levels } or { layerHeight }: the print's layer grid; ceilingOnMiddle
 *               'empty' | 'solid' (boundaryAbove)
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

// --- the steps as plain shapes, for a host without Manifold (the plugins) -------

const BELOW = 0.02;       // mm into the recess, so a cut opens cleanly from the ceiling

const ccwOf = (poly) => (shoelace(poly) > 0 ? poly : [...poly].reverse());

/** Is the outline convex (a round or hex recess)? A turn the wrong way by under
 *  1e-4 rad is float noise on a facet (a big tessellated circle), not a corner. */
export function convex(poly) {
  const p = ccwOf(poly);
  for (let i = 0; i < p.length; i++) {
    const [ax, ay] = p[i], [bx, by] = p[(i + 1) % p.length], [cx, cy] = p[(i + 2) % p.length];
    const ux = bx - ax, uy = by - ay, vx = cx - bx, vy = cy - by;
    if (ux * vy - uy * vx < -1e-4 * Math.hypot(ux, uy) * Math.hypot(vx, vy)) return false;
  }
  return true;
}

/** The part of a convex polygon where nx*x + ny*y >= c (Sutherland-Hodgman, one edge). */
function clip(poly, nx, ny, c) {
  const out = [], s = (q) => nx * q[0] + ny * q[1] - c;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], sa = s(a), sb = s(b);
    if (sa >= 0) out.push(a);
    // a strict crossing only: a vertex on the line is pushed once, above
    if ((sa > 0 && sb < 0) || (sa < 0 && sb > 0)) { const t = sa / (sa - sb); out.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]); }
  }
  return out;
}

/**
 * A counterbore's two cut-outs as plan outlines, in the seated frame: the slot
 * (the recess outline within the hole's width across the slot direction, the
 * ceiling to t1) and the rectangle round the hole (the outline within the hole's
 * extent both ways, t1 to t2) -- what cutters() subtracts, as a slicer host can
 * take them off its own layers. Each piece starts BELOW into the space under it.
 * A recess outline that is not convex gives null: the clip here is exact only for
 * a convex one, so such a part is left as modelled where only these are used.
 * @returns [{ z0, z1, outline: [[x, y]...] (counter-clockwise) }, ...] or null
 */
export function stepPieces(b) {
  if (!convex(b.outer)) return null;
  const [dx, dy] = b.dir, { d0, d1, n0, n1 } = b.inner;
  // across the slot n = -x*dy + y*dx, along it d = x*dx + y*dy
  const slot = clip(clip(ccwOf(b.outer), -dy, dx, n0), dy, -dx, -n1);
  const box = clip(clip(slot, dx, dy, d0), -dx, -dy, -d1);
  if (slot.length < 3 || box.length < 3) return null;
  return [{ z0: b.z - BELOW, z1: b.t1, outline: slot }, { z0: b.t1 - BELOW, z1: b.t2, outline: box }];
}

/** A convex outline (counter-clockwise) from z0 to z1 as a closed triangle soup, 9 per face. */
export function prismSoup({ z0, z1, outline: p }) {
  const n = p.length, out = new Float32Array((4 * n - 4) * 9);
  let k = 0;
  const tri = (a, za, b, zb, c, zc) => { out.set([a[0], a[1], za, b[0], b[1], zb, c[0], c[1], zc], k); k += 9; };
  for (let i = 1; i < n - 1; i++) { tri(p[0], z1, p[i], z1, p[i + 1], z1); tri(p[0], z0, p[i + 1], z0, p[i], z0); }
  for (let i = 0; i < n; i++) {
    const a = p[i], b = p[(i + 1) % n];
    tri(a, z0, b, z0, b, z1); tri(a, z0, b, z1, a, z1);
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
 * On the uncut part the same mask covers the ring alone, so its fins are built as
 * for the cut part: a host that takes the steps off its own way (the plugins:
 * stepPieces) builds on that.
 * @param topo the cut part's topology, or the uncut one; `bores` from findCounterbores
 *             on the uncut part (the cut leaves the part's bounds, so its seat, unchanged)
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

