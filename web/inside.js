/**
 * Is a point inside the part? Ray-parity (plus shells.js where solids overlap), with
 * a grid so it is cheap enough to call while dragging.
 *
 * WHY THIS EXISTS. Fin placement searches with a proximity test: does any part
 * surface cross the slab the fin sweeps (the old fins.js `chooseSpan`, since
 * removed; prop/clearance.js is the caller now). That is cheap
 * and it is what lets the search consider thousands of windows. It is also not
 * quite the same question as "is this fin inside the part", and the gap between
 * the two showed up as a wall buried 2.6mm into a Voron housing that every
 * cheaper check called clear.
 *
 * So the search stays cheap and the ANSWER gets verified: once a fin's geometry
 * exists, its own vertices are tested for containment, and a fin that is inside
 * the part is thrown away. Broad search, exact confirmation.
 *
 * THE GRID IS BUILT IN THE MESH'S ORIGINAL FRAME, never the rotated one, for the
 * same reason overhangs.js welds only once: rotation cannot change which
 * triangles exist or how they relate, so an acceleration structure built once
 * per file stays valid for every orientation. Query points are rotated back into
 * that frame instead. Rebuilding this per drag frame would cost more than the
 * test saves.
 */

import { gridDims } from './gridsize.js';
import { closedShells, inTwoSolids } from './shells.js';

const EPS = 1e-9;
const EDGE_EPS = 1e-9;                 // barycentric: this close to 0 is on an edge
// mm, y and z. Off the float32 grid, and in different directions: an edge can run along
// one nudge, keeping that ray on it.
const RAY_NUDGES = [[3.1415926535e-5, 2.7182818284e-5], [-1.7320508075e-5, 4.1421356237e-5], [2.2360679774e-5, -5.7721566490e-5]];
// solidClearance switches to the coarse grid past this many fine cells a box
const COARSE_CELLS = 64;

/**
 * Bucket every triangle by its (y, z) extent in the mesh's own frame, so a ray
 * cast along +x only has to consider the triangles in one column.
 *
 * Two levels. The fine grid is sized to the mesh (gridsize.js) for the point and
 * small-box queries; `coarse` is the old fixed 64 x 64, for solidClearance's
 * boxes around a big wall triangle, which would walk thousands of fine cells
 * (that walk alone was half of a 512 mm figure's build).
 */
function buildGrid(topo) {
  if (topo._insideGrid) return topo._insideGrid;
  const { pos, nFaces } = topo;

  let minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let v = 0; v < nFaces * 3; v++) {
    const y = pos[v * 3 + 1], z = pos[v * 3 + 2];
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  const [NY, NZ] = gridDims(maxY - minY, maxZ - minZ, nFaces);
  const grid = bucketYZ(pos, nFaces, minY, maxY, minZ, maxZ, NY, NZ);
  grid.cell = (y, z) => {
    const a = Math.min(NY - 1, Math.max(0, Math.floor((y - minY) * grid.sy)));
    const b = Math.min(NZ - 1, Math.max(0, Math.floor((z - minZ) * grid.sz)));
    return a * NZ + b;
  };
  grid.coarse = NY === 64 && NZ === 64
    ? grid : bucketYZ(pos, nFaces, minY, maxY, minZ, maxZ, 64, 64);
  // each face's box, [x0, x1, y0, y1, z0, z1]: solidClearance's broad phase reads a
  // box per candidate, millions a build, and worked each out from the vertices. In
  // pos's own type, so every bound is the vertex coordinate it was.
  const box = new pos.constructor(nFaces * 6);
  for (let f = 0; f < nFaces; f++) {
    const o = f * 9, b = f * 6;
    box[b] = Math.min(pos[o], pos[o + 3], pos[o + 6]); box[b + 1] = Math.max(pos[o], pos[o + 3], pos[o + 6]);
    box[b + 2] = Math.min(pos[o + 1], pos[o + 4], pos[o + 7]); box[b + 3] = Math.max(pos[o + 1], pos[o + 4], pos[o + 7]);
    box[b + 4] = Math.min(pos[o + 2], pos[o + 5], pos[o + 8]); box[b + 5] = Math.max(pos[o + 2], pos[o + 5], pos[o + 8]);
  }
  grid.box = box;
  grid.shells = closedShells(topo);
  return (topo._insideGrid = grid);
}

/** NY x NZ cells over [minY, maxY] x [minZ, maxZ], as CSR (one flat Int32Array
 *  rather than a little array per cell), each cell's faces ascending. */
function bucketYZ(pos, nFaces, minY, maxY, minZ, maxZ, NY, NZ) {
  const sy = NY / Math.max(1e-6, maxY - minY);
  const sz = NZ / Math.max(1e-6, maxZ - minZ);
  const counts = new Int32Array(NY * NZ + 1);
  const span = (f) => {
    const o = f * 9;
    const y0 = Math.min(pos[o + 1], pos[o + 4], pos[o + 7]);
    const y1 = Math.max(pos[o + 1], pos[o + 4], pos[o + 7]);
    const z0 = Math.min(pos[o + 2], pos[o + 5], pos[o + 8]);
    const z1 = Math.max(pos[o + 2], pos[o + 5], pos[o + 8]);
    return [Math.min(NY - 1, Math.max(0, Math.floor((y0 - minY) * sy))),
            Math.min(NY - 1, Math.max(0, Math.floor((y1 - minY) * sy))),
            Math.min(NZ - 1, Math.max(0, Math.floor((z0 - minZ) * sz))),
            Math.min(NZ - 1, Math.max(0, Math.floor((z1 - minZ) * sz)))];
  };

  for (let f = 0; f < nFaces; f++) {
    const [a0, a1, b0, b1] = span(f);
    for (let a = a0; a <= a1; a++) {
      for (let b = b0; b <= b1; b++) counts[a * NZ + b + 1]++;
    }
  }
  for (let i = 0; i < NY * NZ; i++) counts[i + 1] += counts[i];
  const items = new Int32Array(counts[NY * NZ]);
  const cur = counts.slice(0, NY * NZ);
  for (let f = 0; f < nFaces; f++) {
    const [a0, a1, b0, b1] = span(f);
    for (let a = a0; a <= a1; a++) {
      for (let b = b0; b <= b1; b++) items[cur[a * NZ + b]++] = f;
    }
  }
  return { start: counts, items, minY, minZ, sy, sz, NY, NZ };
}

/** Closest point on triangle `f` to (px, py, pz), all in the mesh's own frame. */
function triClosest(pos, f, px, py, pz) {
  const o = f * 9;
  const ax = pos[o], ay = pos[o + 1], az = pos[o + 2];
  const abx = pos[o + 3] - ax, aby = pos[o + 4] - ay, abz = pos[o + 5] - az;
  const acx = pos[o + 6] - ax, acy = pos[o + 7] - ay, acz = pos[o + 8] - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;

  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) return [ax, ay, az];

  const bpx = px - pos[o + 3], bpy = py - pos[o + 4], bpz = pz - pos[o + 5];
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) return [pos[o + 3], pos[o + 4], pos[o + 5]];

  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const t = d1 / (d1 - d3);
    return [ax + abx * t, ay + aby * t, az + abz * t];
  }

  const cpx = px - pos[o + 6], cpy = py - pos[o + 7], cpz = pz - pos[o + 8];
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) return [pos[o + 6], pos[o + 7], pos[o + 8]];

  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const t = d2 / (d2 - d6);
    return [ax + acx * t, ay + acy * t, az + acz * t];
  }

  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const t = (d4 - d3) / ((d4 - d3) + (d5 - d6));
    return [pos[o + 3] + (pos[o + 6] - pos[o + 3]) * t,
            pos[o + 4] + (pos[o + 7] - pos[o + 4]) * t,
            pos[o + 5] + (pos[o + 8] - pos[o + 5]) * t];
  }

  const denom = 1 / (va + vb + vc);
  const v = vb * denom, w = vc * denom;
  return [ax + abx * v + acx * w, ay + aby * v + acy * w, az + abz * v + acz * w];
}

/**
 * The part's closest surface point within `rMax` of a PRINT-space query point,
 * or null if nothing is that close.
 *
 * This is the measurement `insidePart` cannot make: parity says in-or-out, and
 * a surface arriving TANGENT to a wall's face -- or a rib thinner than the gap
 * between two probes -- reads "out" at every probe while sitting 0.005mm away.
 * The prop pipeline burned three rounds of ever-denser parity probing on
 * exactly that (welds at 0.016, 0.005, 0.0005mm survived them all) before
 * conceding the point the checker had been making all along: you cannot
 * bracket a distance with containment tests; you have to measure it.
 *
 * Returns { d, cosUp }: the distance, and the PRINT-space vertical share of
 * the direction toward the surface, so the caller can tell a breakaway
 * interface (above, meant to be `gap` away) from a flank approach (sideways,
 * meant to be clear). Same 0.7 cone the checker uses.
 *
 * Bounded by `rMax`, so only the cells within reach are walked (gridsize.js
 * keeps a cell at least 0.5mm). Triangles spanning
 * several cells are tested more than once rather than deduplicated -- a repeat
 * distance test is cheaper than the bookkeeping.
 */
export function nearestPart(topo, rot, offset, qx, qy, qz, rMax = 0.45) {
  const { pos } = topo;
  const grid = buildGrid(topo);

  const x = qx - offset.x, y = qy - offset.y, z = qz - offset.z;
  const ox = rot[0] * x + rot[1] * y + rot[2] * z;
  const oy = rot[3] * x + rot[4] * y + rot[5] * z;
  const oz = rot[6] * x + rot[7] * y + rot[8] * z;

  const clampA = (v) => Math.min(grid.NY - 1, Math.max(0, v));
  const clampB = (v) => Math.min(grid.NZ - 1, Math.max(0, v));
  const a0 = clampA(Math.floor((oy - rMax - grid.minY) * grid.sy));
  const a1 = clampA(Math.floor((oy + rMax - grid.minY) * grid.sy));
  const b0 = clampB(Math.floor((oz - rMax - grid.minZ) * grid.sz));
  const b1 = clampB(Math.floor((oz + rMax - grid.minZ) * grid.sz));

  let best = rMax * rMax, bx = 0, by = 0, bz = 0, found = false;
  for (let a = a0; a <= a1; a++) {
    for (let b = b0; b <= b1; b++) {
      const c = a * grid.NZ + b;
      for (let i = grid.start[c]; i < grid.start[c + 1]; i++) {
        const q = triClosest(pos, grid.items[i], ox, oy, oz);
        const dx = q[0] - ox, dy = q[1] - oy, dz = q[2] - oz;
        const dd = dx * dx + dy * dy + dz * dz;
        if (dd < best) { best = dd; bx = dx; by = dy; bz = dz; found = true; }
      }
    }
  }
  if (!found) return null;
  const d = Math.sqrt(best);
  // PRINT-space z of a mesh-frame direction: how far "up" the approach points
  const upZ = rot[2] * bx + rot[5] * by + rot[8] * bz;
  return { d, cosUp: d > EPS ? upZ / d : 0 };
}

/** Closest points between segments p0-p1 and q0-q1; returns [pt on P, pt on Q]. */
function segSegClosest(p0, p1, q0, q1) {
  const dx1 = p1[0] - p0[0], dy1 = p1[1] - p0[1], dz1 = p1[2] - p0[2];
  const dx2 = q1[0] - q0[0], dy2 = q1[1] - q0[1], dz2 = q1[2] - q0[2];
  const rx = p0[0] - q0[0], ry = p0[1] - q0[1], rz = p0[2] - q0[2];
  const a = dx1 * dx1 + dy1 * dy1 + dz1 * dz1;
  const e = dx2 * dx2 + dy2 * dy2 + dz2 * dz2;
  const f = dx2 * rx + dy2 * ry + dz2 * rz;
  let s, t;
  if (a <= EPS && e <= EPS) { s = 0; t = 0; }
  else if (a <= EPS) { s = 0; t = Math.min(1, Math.max(0, f / e)); }
  else {
    const c = dx1 * rx + dy1 * ry + dz1 * rz;
    if (e <= EPS) { t = 0; s = Math.min(1, Math.max(0, -c / a)); }
    else {
      const b = dx1 * dx2 + dy1 * dy2 + dz1 * dz2;
      const den = a * e - b * b;
      s = den > EPS ? Math.min(1, Math.max(0, (b * f - c * e) / den)) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = Math.min(1, Math.max(0, -c / a)); }
      else if (t > 1) { t = 1; s = Math.min(1, Math.max(0, (b - c) / a)); }
    }
  }
  return [[p0[0] + dx1 * s, p0[1] + dy1 * s, p0[2] + dz1 * s],
          [q0[0] + dx2 * t, q0[1] + dy2 * t, q0[2] + dz2 * t]];
}

/** Closest point on the triangle at `pos[o..o+9]` to p, plus the vertices. */
function triVerts(pos, f) {
  const o = f * 9;
  return [[pos[o], pos[o + 1], pos[o + 2]],
          [pos[o + 3], pos[o + 4], pos[o + 5]],
          [pos[o + 6], pos[o + 7], pos[o + 8]]];
}

const dist2 = (p, q) => {
  const dx = p[0] - q[0], dy = p[1] - q[1], dz = p[2] - q[2];
  return dx * dx + dy * dy + dz * dz;
};

/**
 * The exact minimum clearance between an added solid and the part, or null if
 * it is at least `rMax` everywhere.
 *
 * This closes the hole every sampled check left open: probing the wall's
 * surface -- with parity OR with distances -- can only promise detection where
 * a probe lands, and the last two welds on hub_corner sat between stations,
 * where no probe ever would (a rib thinner than the station pitch, crossing
 * the corridor mid-span). Flip the measurement: the wall's triangles already
 * exist by this point, the part's triangles have a grid over them, so compute
 * real triangle-to-triangle distance -- vertex-vs-face both ways plus all nine
 * edge pairs -- over the grid's broad phase. No sampling, no blind spots wider
 * than float epsilon. This is the same measurement check_stl.py makes; making
 * it here is what lets the generator trim a weld instead of shipping it.
 *
 * `verts` is the solid's triangle soup in PRINT space, three vertices per
 * triangle. Returns { d, cosUp, x, y, z }: the distance, the print-space
 * vertical share of the approach (0.7 cone, same as the checker), and the
 * closest point on the SOLID, so the caller can find the station that owns it.
 * `tightBounds` adds conservative triangle projection bounds before the exact
 * query. It only prunes pairs farther than rMax; hits and tie order stay intact.
 */
export function solidClearance(topo, rot, offset, verts, rMax = 0.45, tightBounds = false) {
  const { pos } = topo;
  const grid = buildGrid(topo), box = grid.box;
  const clampA = (v) => Math.min(grid.NY - 1, Math.max(0, v));
  const clampB = (v) => Math.min(grid.NZ - 1, Math.max(0, v));

  // The first part triangle wall triangle A pierces, in the coarse grid's cell
  // order -- the walk below with the box rejects, on the old 64 x 64 layout.
  const coarsePierce = (A, xLo, xHi, yLo, yHi, zLo, zHi) => {
    const g = grid.coarse, done = new Set();
    const cA = (v) => Math.min(g.NY - 1, Math.max(0, v));
    const cB = (v) => Math.min(g.NZ - 1, Math.max(0, v));
    const a0 = cA(Math.floor((yLo - rMax - g.minY) * g.sy)), a1 = cA(Math.floor((yHi + rMax - g.minY) * g.sy));
    const b0 = cB(Math.floor((zLo - rMax - g.minZ) * g.sz)), b1 = cB(Math.floor((zHi + rMax - g.minZ) * g.sz));
    for (let a = a0; a <= a1; a++) {
      for (let b = b0; b <= b1; b++) {
        const c = a * g.NZ + b;
        for (let i = g.start[c]; i < g.start[c + 1]; i++) {
          const f = g.items[i];
          if (done.has(f)) continue;
          done.add(f);
          const o = f * 9;
          if (Math.min(pos[o], pos[o + 3], pos[o + 6]) > xHi + rMax) continue;
          if (Math.max(pos[o], pos[o + 3], pos[o + 6]) < xLo - rMax) continue;
          if (Math.min(pos[o + 1], pos[o + 4], pos[o + 7]) > yHi + rMax) continue;
          if (Math.max(pos[o + 1], pos[o + 4], pos[o + 7]) < yLo - rMax) continue;
          if (Math.min(pos[o + 2], pos[o + 5], pos[o + 8]) > zHi + rMax) continue;
          if (Math.max(pos[o + 2], pos[o + 5], pos[o + 8]) < zLo - rMax) continue;
          const hit = triTriPierce(A, triVerts(pos, f));
          if (hit) return hit;
        }
      }
    }
    return null;   // unreachable: the fine walk found a pierce among the same candidates
  };

  // un-rotate the solid's vertices into the mesh frame once
  const mv = new Array(verts.length);
  for (let i = 0; i < verts.length; i++) {
    const x = verts[i][0] - offset.x, y = verts[i][1] - offset.y,
          z = verts[i][2] - offset.z;
    mv[i] = [rot[0] * x + rot[1] * y + rot[2] * z,
             rot[3] * x + rot[4] * y + rot[5] * z,
             rot[6] * x + rot[7] * y + rot[8] * z];
  }

  // A part triangle is registered in every YZ cell its extent touches, so the
  // same (wall triangle, part triangle) pair is otherwise measured once per
  // shared cell -- on a coarse part (few big triangles spanning many cells) that
  // was ~82% of the distance work here, all redundant. A per-wall-triangle
  // generation stamp collapses each pair to one test. This is why nearestPart
  // (rMax 0.45, normal-sized tris, a 3x3 neighbourhood) deliberately does NOT
  // dedup and this does: the repeat rate is only pathological for the exact,
  // full-mesh weld check, on parts whose triangles are large next to a cell.
  // Skipping a repeat of an identical pair cannot change the running minimum, so
  // the output is bit-identical. Stamp is cached on `topo` (like the grid) and
  // the generation is monotonic across calls; the array is only ever read where
  // the current generation matches, so a fresh array of zeros is safe.
  const seen = (topo._scSeen && topo._scSeen.length === topo.nFaces)
    ? topo._scSeen : (topo._scSeen = new Int32Array(topo.nFaces));
  let gen = topo._scGen | 0;
  if (gen > 2e9) { seen.fill(0); gen = 0; }   // guard Int32 overflow on a long-lived worker

  let best = rMax * rMax, bp = null, bq = null;
  for (let t = 0; t < mv.length; t += 3) {
    gen++;
    const A = [mv[t], mv[t + 1], mv[t + 2]];
    // Optional tighter broad phase for long isolated-strut walls: their boxes
    // in mesh space can cover much of a tilted part. Projection onto ANY axis
    // bounds distance, so separating by more than rMax cannot hide a hit.
    // These four axes describe the triangle's plane and its three edge sides.
    const axes = tightBounds ? [] : null;
    const triSize = tightBounds ? Math.max(...A.flat().map(Math.abs)) : 0;
    if (tightBounds) {
      const sub = (a, b) => a.map((v, k) => v - b[k]);
      const cross = (a, b) => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
      const ab = sub(A[1], A[0]), ac = sub(A[2], A[0]), normal = cross(ab, ac);
      for (const n of [normal, cross(normal, ab), cross(normal, sub(A[2], A[1])), cross(normal, ac)]) {
        const reach = rMax * Math.hypot(...n);
        if (!(reach > 0) || !Number.isFinite(reach)) continue;
        const p = [0, n.reduce((s,v,k)=>s+v*ab[k],0), n.reduce((s,v,k)=>s+v*ac[k],0)];
        axes.push({n, lo:Math.min(...p)-reach, hi:Math.max(...p)+reach,
          errorScale:32*Number.EPSILON*n.reduce((s,v)=>s+Math.abs(v),0)});
      }
    }
    let xLo = Infinity, xHi = -Infinity;
    let yLo = Infinity, yHi = -Infinity, zLo = Infinity, zHi = -Infinity;
    for (const q of A) {
      if (q[0] < xLo) xLo = q[0]; if (q[0] > xHi) xHi = q[0];
      if (q[1] < yLo) yLo = q[1]; if (q[1] > yHi) yHi = q[1];
      if (q[2] < zLo) zLo = q[2]; if (q[2] > zHi) zHi = q[2];
    }
    // the fine grid unless this triangle's box spans more than COARSE_CELLS of
    // it; then the coarse one (fewer, fuller cells beat a walk of empty ones)
    let g = grid;
    let a0 = clampA(Math.floor((yLo - rMax - g.minY) * g.sy));
    let a1 = clampA(Math.floor((yHi + rMax - g.minY) * g.sy));
    let b0 = clampB(Math.floor((zLo - rMax - g.minZ) * g.sz));
    let b1 = clampB(Math.floor((zHi + rMax - g.minZ) * g.sz));
    if ((a1 - a0 + 1) * (b1 - b0 + 1) > COARSE_CELLS) {
      g = grid.coarse;
      const cA = (v) => Math.min(g.NY - 1, Math.max(0, v));
      const cB = (v) => Math.min(g.NZ - 1, Math.max(0, v));
      a0 = cA(Math.floor((yLo - rMax - g.minY) * g.sy));
      a1 = cA(Math.floor((yHi + rMax - g.minY) * g.sy));
      b0 = cB(Math.floor((zLo - rMax - g.minZ) * g.sz));
      b1 = cB(Math.floor((zHi + rMax - g.minZ) * g.sz));
    }

    for (let a = a0; a <= a1; a++) {
      for (let b = b0; b <= b1; b++) {
        const c = a * g.NZ + b;
        for (let i = g.start[c]; i < g.start[c + 1]; i++) {
          const f = g.items[i];
          if (seen[f] === gen) continue;   // this part tri already measured vs this wall tri
          seen[f] = gen;
          // reject on the axis-aligned boxes before any real geometry -- a
          // triangle appears in every cell its span touches, so most
          // candidates here are nowhere near this particular solid triangle
          const bb = f * 6;
          if (box[bb] > xHi + rMax || box[bb + 1] < xLo - rMax || box[bb + 2] > yHi + rMax
              || box[bb + 3] < yLo - rMax || box[bb + 4] > zHi + rMax || box[bb + 5] < zLo - rMax) continue;

          const B = triVerts(pos, f);
          if (axes?.length) {
            const size = Math.max(triSize, Math.abs(B[0][0]), Math.abs(B[0][1]), Math.abs(B[0][2]),
              Math.abs(B[1][0]), Math.abs(B[1][1]), Math.abs(B[1][2]),
              Math.abs(B[2][0]), Math.abs(B[2][1]), Math.abs(B[2][2]));
            let separated = false;
            for (const {n,lo,hi,errorScale} of axes) {
              let low = Infinity, high = -Infinity;
              for (const p of B) {
                const d = n[0]*(p[0]-A[0][0])+n[1]*(p[1]-A[0][1])+n[2]*(p[2]-A[0][2]);
                low = Math.min(low,d); high = Math.max(high,d);
              }
              // Outward rounding guard for translated coordinates and dot products.
              const error = size*errorScale;
              if (low > hi+error || high < lo-error) { separated = true; break; }
            }
            if (separated) continue;
          }

          // INTERSECTION FIRST. Every distance primitive below is only valid
          // for triangles that do not cross: an edge piercing the other
          // triangle's interior is at distance zero while every vertex-face
          // and edge-edge pair measures finite -- which is exactly how a wall
          // whose end cap ran 0.85mm into a part face was certified "0.167mm
          // clear" while the checker read 0.001.
          let pierce = triTriPierce(A, B);
          if (pierce) {
            // Which pierce is reported (callers trim the station nearest it)
            // depends on the order the cells are walked. Report the one the old
            // 64 x 64 walk met first, so the trim is the same at any grid size.
            if (g !== grid.coarse) pierce = coarsePierce(A, xLo, xHi, yLo, yHi, zLo, zHi);
            best = 0; bp = pierce; bq = pierce;
            a = a1 + 1; b = b1 + 1; t = mv.length;   // nothing beats zero
            break;
          }

          // verts of the part tri against the solid tri and vice versa
          for (const q of B) {
            const cp = triClosestP(A, q);
            const dd = dist2(cp, q);
            if (dd < best) { best = dd; bp = cp; bq = q; }
          }
          for (const q of A) {
            const cp = triClosestP(B, q);
            const dd = dist2(q, cp);
            if (dd < best) { best = dd; bp = q; bq = cp; }
          }
          // all nine edge pairs
          for (let ea = 0; ea < 3; ea++) {
            for (let eb = 0; eb < 3; eb++) {
              const [pA, pB] = segSegClosest(A[ea], A[(ea + 1) % 3],
                                             B[eb], B[(eb + 1) % 3]);
              const dd = dist2(pA, pB);
              if (dd < best) { best = dd; bp = pA; bq = pB; }
            }
          }
        }
      }
    }
  }
  topo._scGen = gen;   // keep the stamp generation monotonic across calls
  if (!bp) return null;
  const d = Math.sqrt(best);
  const dx = bq[0] - bp[0], dy = bq[1] - bp[1], dz = bq[2] - bp[2];
  const upZ = rot[2] * dx + rot[5] * dy + rot[8] * dz;
  // the solid-side point, back in print space
  const px = rot[0] * bp[0] + rot[3] * bp[1] + rot[6] * bp[2] + offset.x;
  const py = rot[1] * bp[0] + rot[4] * bp[1] + rot[7] * bp[2] + offset.y;
  const pz = rot[2] * bp[0] + rot[5] * bp[1] + rot[8] * bp[2] + offset.z;
  return { d, cosUp: d > EPS ? upZ / d : 0, x: px, y: py, z: pz };
}

/** Segment p-q against triangle A-B-C (Moller-Trumbore); the hit point or null. */
function segTriHit(p, q, A, B, C) {
  const dx = q[0] - p[0], dy = q[1] - p[1], dz = q[2] - p[2];
  const e1x = B[0] - A[0], e1y = B[1] - A[1], e1z = B[2] - A[2];
  const e2x = C[0] - A[0], e2y = C[1] - A[1], e2z = C[2] - A[2];
  const hx = dy * e2z - dz * e2y;
  const hy = dz * e2x - dx * e2z;
  const hz = dx * e2y - dy * e2x;
  const a = e1x * hx + e1y * hy + e1z * hz;
  // parallel; grazing is distance work. Relative to the lengths: `a` is a triple
  // product (mm^3), and an edge lying IN the triangle's plane measures ~1e-12 of
  // rounding on mm-sized parts -- past an absolute 1e-12 it read as a pierce at a
  // garbage point (cube X40: a wall's end cap in the plane of the part's top edge,
  // 0.2 mm clear, trimmed as a weld under a 1e-9 rad nudge; local issue 023).
  const scale = Math.hypot(dx, dy, dz) * Math.hypot(e1x, e1y, e1z) * Math.hypot(e2x, e2y, e2z);
  if (Math.abs(a) <= 1e-9 * scale) return null;
  const f = 1 / a;
  const sx = p[0] - A[0], sy = p[1] - A[1], sz = p[2] - A[2];
  const u = f * (sx * hx + sy * hy + sz * hz);
  if (u < 0 || u > 1) return null;
  const qx = sy * e1z - sz * e1y;
  const qy = sz * e1x - sx * e1z;
  const qz = sx * e1y - sy * e1x;
  const v = f * (dx * qx + dy * qy + dz * qz);
  if (v < 0 || u + v > 1) return null;
  const t = f * (e2x * qx + e2y * qy + e2z * qz);
  if (t < 0 || t > 1) return null;
  return [p[0] + dx * t, p[1] + dy * t, p[2] + dz * t];
}

/** Do triangles A and B cross? The piercing point if so, else null. */
function triTriPierce(A, B) {
  for (let e = 0; e < 3; e++) {
    const hit = segTriHit(A[e], A[(e + 1) % 3], B[0], B[1], B[2])
             || segTriHit(B[e], B[(e + 1) % 3], A[0], A[1], A[2]);
    if (hit) return hit;
  }
  return null;
}

/** triClosest, but for a triangle given as three vertex arrays. */
function triClosestP(T, p) {
  const [A, B, C] = T;
  const abx = B[0] - A[0], aby = B[1] - A[1], abz = B[2] - A[2];
  const acx = C[0] - A[0], acy = C[1] - A[1], acz = C[2] - A[2];
  const apx = p[0] - A[0], apy = p[1] - A[1], apz = p[2] - A[2];

  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) return A;

  const bpx = p[0] - B[0], bpy = p[1] - B[1], bpz = p[2] - B[2];
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) return B;

  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const t = d1 / (d1 - d3);
    return [A[0] + abx * t, A[1] + aby * t, A[2] + abz * t];
  }

  const cpx = p[0] - C[0], cpy = p[1] - C[1], cpz = p[2] - C[2];
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) return C;

  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const t = d2 / (d2 - d6);
    return [A[0] + acx * t, A[1] + acy * t, A[2] + acz * t];
  }

  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const t = (d4 - d3) / ((d4 - d3) + (d5 - d6));
    return [B[0] + (C[0] - B[0]) * t, B[1] + (C[1] - B[1]) * t,
            B[2] + (C[2] - B[2]) * t];
  }

  const denom = 1 / (va + vb + vc);
  const v = vb * denom, w = vc * denom;
  return [A[0] + abx * v + acx * w, A[1] + aby * v + acy * w,
          A[2] + abz * v + acz * w];
}

/**
 * Containment by ray parity along +x, for a query point given in PRINT space; a
 * point two overlapping solids both hold is inside too (shells.js).
 *
 * `rot` is the column-major orientation and `offset` the seating translation, so
 * the point is un-seated and un-rotated back into the mesh's own frame before
 * the test -- which is what lets the grid be orientation-independent.
 */
export function insidePart(topo, rot, offset, qx, qy, qz) {
  const grid = buildGrid(topo);

  // inverse of an orthonormal rotation is its transpose
  const x = qx - offset.x, y = qy - offset.y, z = qz - offset.z;
  const ox = rot[0] * x + rot[1] * y + rot[2] * z;
  const oy = rot[3] * x + rot[4] * y + rot[5] * z;
  const oz = rot[6] * x + rot[7] * y + rot[8] * z;

  // A ray through a shared edge or vertex counts every face meeting there, so parity
  // reads noise. A part centred on its axes puts rays exactly on those (#450: a false
  // "buried" under a ball's pole). Cast again a hair off. Ordinary queries never do.
  const n = castAt(topo.pos, grid, ox, oy, oz);
  // Every cast on an edge has no answer to read; say outside, as a miss does. The main
  // wall paths also measure against the mesh (nearestPart, solidClearance).
  if (n <= 0) return false;
  if (n & 1) return true;
  // Even: outside, unless two overlapping solids both hold the point (shells.js).
  return !!grid.shells && inOverlap(topo.pos, grid, ox, oy, oz);
}

/**
 * Is a mesh-frame point in material, with one of the closed shells `solids` (shells.js)
 * holding it? insidePart's answer, but only where the ray meets closed shells alone: an
 * open face on its way may be a cavity's broken wall or a stray, and then nothing is
 * claimed. No readable cast: no.
 */
export function heldByShells(topo, solids, x, y, z) {
  const grid = buildGrid(topo), { shells } = grid, hits = [];
  if (!shells || castAt(topo.pos, grid, x, y, z, hits) < 0) return false;
  const odd = new Set();
  for (const f of hits) {
    const s = shells.of[f];
    if (s < 0) return false;
    if (!odd.delete(s)) odd.add(s);
  }
  if (!solids.some((s) => odd.has(s))) return false;
  // one solid, or solids none of which can be another's cavity: no more to ask
  if (odd.size & 1) return true;
  const alone = aloneOf(grid);
  return [...odd].every((s) => alone[s]) || inOverlap(topo.pos, grid, x, y, z);
}

/** Per closed shell: a solid whose box neither holds another shell's nor lies in one. */
function aloneOf(grid) {
  if (grid.alone) return grid.alone;
  const { box, outward } = grid.shells;
  const alone = Uint8Array.from(outward, (o) => (o ? 1 : 0));
  const holds = (A, B) => [0, 2, 4].every((k) => B[k] >= A[k] - 0.02 && B[k + 1] <= A[k + 1] + 0.02);
  const byX = box.map((_, i) => i).sort((a, b) => box[a][0] - box[b][0]);
  for (let i = 0; i < byX.length; i++) {
    const a = byX[i];
    for (let j = i + 1; j < byX.length && box[byX[j]][0] <= box[a][1] + 0.02; j++) {
      const b = byX[j];
      if (holds(box[a], box[b]) || holds(box[b], box[a])) alone[a] = alone[b] = 0;
    }
  }
  return (grid.alone = alone);
}

/** crossingsAt, cast again a hair off while it lands on an edge. */
function castAt(pos, grid, ox, oy, oz, hits, only) {
  let n = crossingsAt(pos, grid, ox, oy, oz, hits, only);
  for (let i = 0; n < 0 && i < RAY_NUDGES.length; i++) {
    n = crossingsAt(pos, grid, ox, oy + RAY_NUDGES[i][0], oz + RAY_NUDGES[i][1], hits, only);
  }
  return n;
}

/** Do two solids hold this mesh-frame point? Casts again, keeping the faces it crossed. */
function inOverlap(pos, grid, ox, oy, oz) {
  const hits = [];
  castAt(pos, grid, ox, oy, oz, hits);
  const holds = (shell, x, y, z) => {
    const n = castAt(pos, grid, x, y, z, null, shell);
    return n < 0 || (n & 1) === 1;       // no readable cast is no proof it is outside
  };
  const near = (shell, x, y, z, mm) => shellWithin(pos, grid, shell, x, y, z, mm);
  return inTwoSolids(pos, grid.shells, hits, holds, near);
}

/** Is `shell`'s surface within `mm` of the mesh-frame point? Reads only the cells in
 *  reach: a whole-shell scan, once a pair, stalled a big part with many studs. */
function shellWithin(pos, grid, shell, x, y, z, mm) {
  const { box, NY, NZ } = grid;
  const at = (v, n) => Math.min(n - 1, Math.max(0, Math.floor(v)));
  const a1 = at((y + mm - grid.minY) * grid.sy, NY), b1 = at((z + mm - grid.minZ) * grid.sz, NZ);
  for (let a = at((y - mm - grid.minY) * grid.sy, NY); a <= a1; a++) {
    for (let b = at((z - mm - grid.minZ) * grid.sz, NZ); b <= b1; b++) {
      const c = a * NZ + b;
      for (let i = grid.start[c]; i < grid.start[c + 1]; i++) {
        const f = grid.items[i], bb = f * 6;
        if (grid.shells.of[f] !== shell || box[bb] > x + mm || box[bb + 1] < x - mm
            || box[bb + 2] > y + mm || box[bb + 3] < y - mm
            || box[bb + 4] > z + mm || box[bb + 5] < z - mm) continue;
        const q = triClosest(pos, f, x, y, z);
        if (Math.hypot(q[0] - x, q[1] - y, q[2] - z) <= mm) return true;
      }
    }
  }
  return false;
}

/**
 * Forward crossings of the +x ray at (oy, oz); -1 if it hit an edge or vertex.
 * `hits` collects the faces crossed; `only` counts one shell's faces alone.
 */
function crossingsAt(pos, grid, ox, oy, oz, hits, only) {
  const c = grid.cell(oy, oz);
  if (hits) hits.length = 0;
  let crossings = 0;
  for (let i = grid.start[c]; i < grid.start[c + 1]; i++) {
    if (only !== undefined && grid.shells.of[grid.items[i]] !== only) continue;
    const o = grid.items[i] * 9;
    const ay = pos[o + 1], az = pos[o + 2];
    const by = pos[o + 4], bz = pos[o + 5];
    const cy = pos[o + 7], cz = pos[o + 8];

    // barycentric of (oy, oz) within the triangle projected onto the y-z plane
    const d = (bz - cz) * (ay - cy) + (cy - by) * (az - cz);
    if (Math.abs(d) < EPS) continue;
    const l1 = ((bz - cz) * (oy - cy) + (cy - by) * (oz - cz)) / d;
    const l2 = ((cz - az) * (oy - cy) + (ay - cy) * (oz - cz)) / d;
    const l3 = 1 - l1 - l2;
    if (l1 < -EDGE_EPS || l2 < -EDGE_EPS || l3 < -EDGE_EPS) continue;

    // x where the ray meets the triangle's plane; only forward hits count
    const hx = l1 * pos[o] + l2 * pos[o + 3] + l3 * pos[o + 6];
    if (hx <= ox) continue;
    if (l1 < EDGE_EPS || l2 < EDGE_EPS || l3 < EDGE_EPS) return -1;
    crossings++;
    if (hits) hits.push(grid.items[i]);
  }
  return crossings;
}
