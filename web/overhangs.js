/**
 * Overhang analysis, in print space (Z up, mm, bed plane at z = 0).
 *
 * Deliberately mirrors prototype/spike_overhangs.py constant-for-constant, so the
 * browser and the Python probes report the same numbers on the same file. If one
 * of these values changes, change it in both places.
 *
 * Two-stage by design, and the split is what makes rotation cheap:
 *   buildTopology()  welds vertices and finds face adjacency. Expensive, but BOTH
 *                    are rotation-invariant -- turning a part cannot change which
 *                    triangles touch -- so this runs ONCE per loaded file.
 *   analyze()        applies an orientation, re-seats the part on the plate, and
 *                    re-classifies. Linear and allocation-free, so it can run on
 *                    every frame of a gizmo drag.
 */

import { isBuried } from './buried.js';

export const BED_EPS = 0.35;          // mm; a face this close to the plate IS the bottom
export const MIN_REGION_AREA = 12.0;  // mm^2; ignore slivers
export const DEFAULT_THRESHOLD = 45;  // degrees from the plate

/**
 * A face sitting EXACTLY on the threshold is self-supporting and must not be
 * flagged. This matters far more than it sounds: 45 degrees is the canonical
 * designed-in chamfer angle, so real parts carry thousands of faces landing
 * exactly on the boundary, and the comparison must not decide them by float
 * noise. On one Voron part the difference was only 45 faces but 318 mm^2 -- a
 * 2.1x overstatement of overhang area, and fins on a part that needs none.
 */
export const ANGLE_EPS = 1e-4;        // ~0.008 degrees of slack

/** Column-major identity, matching THREE.Matrix3.elements. */
export const IDENTITY3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

/** Quantise to 1e-3 mm so vertices shared between triangles weld together. */
const NaN_KEY = Number.MAX_VALUE;          // never a real quantised coordinate (rounds of v*1000 overflow to Infinity first)
const q3 = (v) => {
  const q = Math.round(v * 1000);
  return q === q ? q + 0 : NaN_KEY;        // +0: -0 welds with 0; every NaN welds together
};

// The welds below key on numbers through open-addressed hash tables. They used to
// key on strings in a Map (`${qx},${qy},${qz}`, `${a}_${b}`), which welded a
// 1.5M-face part in 3.5 s on the page thread at load. Same keys, same equality
// (a number's string is unique to it, bar -0 and NaN, handled in q3), same
// first-seen ids, so the topology is identical.
const mix = (h, v) => Math.imul(h ^ (v | 0) ^ ((v / 4294967296) | 0), 0x9e3779b1);
// imul's low bits see only the input's low bits, and the table index IS the low
// bits: fold the high half down, or a part on a power-of-two micron grid piles
// into a few slots (45x slower on a 65.536 mm grid).
const slot = (h, cap) => (h ^ (h >>> 16)) & (cap - 1);
function tableSize(n) {
  let cap = 16;
  while (cap < n * 2) cap *= 2;
  return cap;
}

/**
 * Per-face geometry + face adjacency for a non-indexed STL BufferGeometry.
 * STL is triangle soup: every triangle carries its own copy of each vertex, so
 * adjacency only exists after welding.
 */
export function buildTopology(geometry) {
  const pos = geometry.getAttribute('position').array;
  const nFaces = pos.length / 9;

  // float64: normals are compared against a threshold that real parts land
  // exactly on, and float32 rounding alone can flip a 45-degree chamfer.
  const nrm = new Float64Array(nFaces * 3);
  const area = new Float64Array(nFaces);

  // vertex weld: slot -> id, with the id's quantised key in vk
  const vCap = tableSize(nFaces * 3);
  const vSlot = new Int32Array(vCap).fill(-1);
  const vk = new Float64Array(nFaces * 9);
  let nVerts = 0;
  const vid = new Int32Array(nFaces * 3);

  for (let f = 0; f < nFaces; f++) {
    const o = f * 9;
    const ax = pos[o], ay = pos[o + 1], az = pos[o + 2];
    const bx = pos[o + 3], by = pos[o + 4], bz = pos[o + 5];
    const cx = pos[o + 6], cy = pos[o + 7], cz = pos[o + 8];

    // Face normal from the winding, NOT from the STL's stored normal attribute --
    // exported normals are routinely zero-length or inconsistent, and a wrong
    // normal here silently mislabels an overhang.
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    const px = uy * vz - uz * vy;
    const py = uz * vx - ux * vz;
    const pz = ux * vy - uy * vx;
    const len = Math.hypot(px, py, pz);

    if (len > 1e-12) {
      nrm[f * 3] = px / len;
      nrm[f * 3 + 1] = py / len;
      nrm[f * 3 + 2] = pz / len;
    }
    area[f] = 0.5 * len;

    for (let i = 0; i < 3; i++) {
      const qx = q3(pos[o + i * 3]), qy = q3(pos[o + i * 3 + 1]), qz = q3(pos[o + i * 3 + 2]);
      let h = slot(mix(mix(mix(0x811c9dc5, qx), qy), qz), vCap);
      let id;
      for (;;) {
        id = vSlot[h];
        if (id < 0) {
          id = vSlot[h] = nVerts++;
          vk[id * 3] = qx; vk[id * 3 + 1] = qy; vk[id * 3 + 2] = qz;
          break;
        }
        if (vk[id * 3] === qx && vk[id * 3 + 1] === qy && vk[id * 3 + 2] === qz) break;
        h = (h + 1) & (vCap - 1);
      }
      vid[f * 3 + i] = id;
    }
  }

  // face adjacency via shared welded edges
  // edge -> the first face that had it: slot -> edge number, edge's ends in ek
  const eCap = tableSize(nFaces * 3);
  const eSlot = new Int32Array(eCap).fill(-1);
  const ek = new Int32Array(nFaces * 6);
  const eFace = new Int32Array(nFaces * 3);
  const eOdd = new Uint8Array(nFaces * 3);   // 1: an odd number of faces has met this edge
  let nEdges = 0;
  const adjA = [], adjB = [];
  for (let f = 0; f < nFaces; f++) {
    for (let i = 0; i < 3; i++) {
      const u = vid[f * 3 + i], v = vid[f * 3 + ((i + 1) % 3)];
      const a = u < v ? u : v, b = u < v ? v : u;
      let h = slot(mix(mix(0x811c9dc5, a), b), eCap);
      for (;;) {
        const e = eSlot[h];
        if (e < 0) {
          eSlot[h] = nEdges; ek[nEdges * 2] = a; ek[nEdges * 2 + 1] = b; eOdd[nEdges] = 1; eFace[nEdges++] = f;
          break;
        }
        if (ek[e * 2] === a && ek[e * 2 + 1] === b) {
          eOdd[e] ^= 1;
          adjA.push(eFace[e]); adjB.push(f);
          break;
        }
        h = (h + 1) & (eCap - 1);
      }
    }
  }

  // An edge an odd number of faces meet at borders a gap. An even count above 2 does
  // not (two solids touching along an edge), and parity also survives the weld above
  // folding a tiny face flat, which counting "not exactly 2" took for damage. The
  // folded face's own zero-length edge is no edge.
  let openEdges = 0;
  for (let e = 0; e < nEdges; e++) if (eOdd[e] && ek[e * 2] !== ek[e * 2 + 1]) openEdges++;

  return {
    pos, nFaces, nrm, area,
    vid,                       // welded vertex id per face corner (islands.js walks vertices)
    adjA: Int32Array.from(adjA),
    adjB: Int32Array.from(adjB),
    vertexCount: nVerts,
    edgeCount: nEdges,
    meshHealth: { openEdges, watertight: openEdges === 0 },
    // scratch, reused across analyze() calls so a gizmo drag allocates nothing
    _zr: new Float64Array(nFaces * 3),
    _parent: new Int32Array(nFaces),
    _over: new Uint8Array(nFaces),
    _kept: new Uint8Array(nFaces),
    _onBed: new Uint8Array(nFaces),
  };
}

/**
 * Flag overhang faces and cluster them into regions, for the part held in
 * orientation `rot`.
 *
 * @param rot  9-element COLUMN-major rotation, i.e. THREE.Matrix3.elements, so
 *             the rotated Z of a point is rot[2]*x + rot[5]*y + rot[8]*z.
 *
 * The part is re-seated on the plate as part of the same pass: bounds are taken
 * in the rotated frame and everything is measured relative to the lowest point,
 * so "bed contact" means contact after the rotation, not before it.
 */
export function analyze(topo, thresholdDeg = DEFAULT_THRESHOLD, rot = IDENTITY3) {
  const { pos, nFaces, nrm, area, adjA, adjB } = topo;
  // faces a host has made bridges for this pose (counterbore.js): not overhangs
  const bridged = topo.bridged ?? null;
  const cut = -(Math.cos((thresholdDeg * Math.PI) / 180) + ANGLE_EPS);

  const zr = topo._zr;
  let minX = Infinity, maxX = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;

  for (let v = 0, p = 0; v < nFaces * 3; v++, p += 3) {
    const x = pos[p], y = pos[p + 1], z = pos[p + 2];
    const xr = rot[0] * x + rot[3] * y + rot[6] * z;
    const yr = rot[1] * x + rot[4] * y + rot[7] * z;
    const zz = rot[2] * x + rot[5] * y + rot[8] * z;
    zr[v] = zz;
    if (xr < minX) minX = xr; if (xr > maxX) maxX = xr;
    if (yr < minY) minY = yr; if (yr > maxY) maxY = yr;
    if (zz < minZ) minZ = zz; if (zz > maxZ) maxZ = zz;
  }

  const onBed = topo._onBed.fill(0);
  const over = topo._over.fill(0);
  let bedArea = 0, overArea = 0, overFaceCount = 0;

  for (let f = 0; f < nFaces; f++) {
    // face height above the plate, after re-seating on the lowest point
    const h = Math.max(zr[f * 3], zr[f * 3 + 1], zr[f * 3 + 2]) - minZ;
    if (h < BED_EPS) { onBed[f] = 1; bedArea += area[f]; continue; }

    const nzr = rot[2] * nrm[f * 3] + rot[5] * nrm[f * 3 + 1] + rot[8] * nrm[f * 3 + 2];
    // (a face sunk into another solid of the part is no overhang: buried.js)
    if (nzr < cut && !(bridged && bridged[f]) && !isBuried(topo, f)) { over[f] = 1; overArea += area[f]; overFaceCount++; }
  }

  // union-find over adjacent overhang faces
  const parent = topo._parent;
  for (let f = 0; f < nFaces; f++) parent[f] = f;
  const find = (x) => {
    while (parent[x] !== x) x = parent[x] = parent[parent[x]];
    return x;
  };
  for (let e = 0; e < adjA.length; e++) {
    const a = adjA[e], b = adjB[e];
    if (!over[a] || !over[b]) continue;
    const ra = find(a), rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  }

  const byRoot = new Map();
  for (let f = 0; f < nFaces; f++) {
    if (!over[f]) continue;
    const r = find(f);
    const g = byRoot.get(r);
    if (g) { g.faces.push(f); g.area += area[f]; }
    else byRoot.set(r, { faces: [f], area: area[f] });
  }

  const raw = [...byRoot.values()];
  const regions = raw
    .filter((g) => g.area >= MIN_REGION_AREA)
    .sort((a, b) => b.area - a.area);

  // faces that survived the region-area filter, for shading
  const kept = topo._kept.fill(0);
  for (const g of regions) for (const f of g.faces) kept[f] = 1;

  return {
    over, kept, onBed, regions,
    up: [rot[2], rot[5], rot[8]],   // print +z in the part's frame (fins/leavebare.js)
    rawRegionCount: raw.length,
    overArea, bedArea, overFaceCount,
    // where the rotated part sits, so the caller can drop it onto the plate
    offset: { x: -(minX + maxX) / 2, y: -(minY + maxY) / 2, z: -minZ },
    size: { x: maxX - minX, y: maxY - minY, z: maxZ - minZ },
  };
}
