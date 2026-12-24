/**
 * Leave bare (local issue 084, GitHub #531): overhangs the user has marked as fine
 * to print unsupported, so Auto and Full place nothing there and lay their other
 * walls as if that red weren't there.
 *
 * A mark is a point on the part, in the topology's own frame (the part as loaded,
 * before any pose: the frame drawn walls are kept in). Not a face index: a
 * counterbore re-cut renumbers the faces (ui/counterbores.js), and the overhang a
 * face belongs to changes with the pose. At build time each mark names the overhang
 * it sits on in THIS pose: its nearest face, and every overhang face joined to it.
 * A mark whose face isn't overhang this way up marks nothing (and comes back when
 * the part is turned back).
 *
 * A mark carried over from a slicer's painted blocker (fins/blockers.js) has four
 * more numbers, which keep it to the pose and the patch it was painted on.
 *
 * The mask rides on the analysis as `result.leaveBare`; coverage.js classify gives
 * those faces the BARE class, which automaticTargets excludes like a small hole's
 * ceiling. Pure, no DOM: the page and the worker both import it.
 */

/** Closest point on triangle abc to p, squared distance (Ericson, RTCD 5.1.5). */
function triDist2(px, py, pz, P, o) {
  const ax = P[o], ay = P[o + 1], az = P[o + 2];
  const bx = P[o + 3], by = P[o + 4], bz = P[o + 5];
  const cx = P[o + 6], cy = P[o + 7], cz = P[o + 8];
  const abx = bx - ax, aby = by - ay, abz = bz - az;
  const acx = cx - ax, acy = cy - ay, acz = cz - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;
  const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
  let qx, qy, qz;
  if (d1 <= 0 && d2 <= 0) { qx = ax; qy = ay; qz = az; } else {
    const bpx = px - bx, bpy = py - by, bpz = pz - bz;
    const d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
    if (d3 >= 0 && d4 <= d3) { qx = bx; qy = by; qz = bz; } else {
      const vc = d1 * d4 - d3 * d2;
      if (vc <= 0 && d1 >= 0 && d3 <= 0) {
        const v = d1 / (d1 - d3);
        qx = ax + v * abx; qy = ay + v * aby; qz = az + v * abz;
      } else {
        const cpx = px - cx, cpy = py - cy, cpz = pz - cz;
        const d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
        if (d6 >= 0 && d5 <= d6) { qx = cx; qy = cy; qz = cz; } else {
          const vb = d5 * d2 - d1 * d6;
          if (vb <= 0 && d2 >= 0 && d6 <= 0) {
            const w = d2 / (d2 - d6);
            qx = ax + w * acx; qy = ay + w * acy; qz = az + w * acz;
          } else {
            const va = d3 * d6 - d5 * d4;
            if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
              const w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
              qx = bx + w * (cx - bx); qy = by + w * (cy - by); qz = bz + w * (cz - bz);
            } else {
              const den = 1 / (va + vb + vc), v = vb * den, w = vc * den;
              qx = ax + abx * v + acx * w; qy = ay + aby * v + acy * w; qz = az + abz * v + acz * w;
            }
          }
        }
      }
    }
  }
  const dx = px - qx, dy = py - qy, dz = pz - qz;
  return dx * dx + dy * dy + dz * dz;
}

/** The face of `topo` nearest point p ([x, y, z], the topology's frame), or -1. */
export function nearestFace(topo, p) {
  const { pos, nFaces } = topo;
  const [px, py, pz] = p;
  let best = -1, bestD = Infinity;
  for (let f = 0; f < nFaces; f++) {
    const o = f * 9;
    // a box test first: most faces are nowhere near
    let gap = 0;
    for (let k = 0; k < 3; k++) {
      const a = pos[o + k], b = pos[o + 3 + k], c = pos[o + 6 + k], v = p[k];
      const lo = a < b ? (a < c ? a : c) : (b < c ? b : c);
      const hi = a > b ? (a > c ? a : c) : (b > c ? b : c);
      const d = v < lo ? lo - v : v > hi ? v - hi : 0;
      gap += d * d;
    }
    if (gap >= bestD) continue;
    const d = triDist2(px, py, pz, pos, o);
    if (d < bestD) { bestD = d; best = f; }
  }
  return best;
}

// Each mark's face depends on the topology alone, not the pose: found once per
// topology (a drag re-analyses every frame and repaints with the mask).
const facesOf = new WeakMap();   // topo -> Map(mark key -> face)
const keyOf = (p) => `${p[0]},${p[1]},${p[2]}`;

/** The faces `marks` sit on, one per mark (-1 for none). */
export function markFaces(topo, marks) {
  let cache = facesOf.get(topo);
  if (!cache) facesOf.set(topo, (cache = new Map()));
  return marks.map((p) => {
    const k = keyOf(p);
    if (!cache.has(k)) cache.set(k, nearestFace(topo, p));
    return cache.get(k);
  });
}

/** Is `marks` a list of marks (what opts.leaveBare takes)? A point, or a painted
 *  blocker's seven numbers (fins/blockers.js). */
export const validMarks = (marks) => Array.isArray(marks)
  && marks.every((p) => Array.isArray(p) && (p.length === 3 || p.length === 7) && p.every(Number.isFinite));

/**
 * Each overhang face's patch (the faces joined to it by shared edges, the same joins
 * analyze makes its regions of), as a root face index; -1 off the overhang.
 */
export function overhangPatches(topo, over) {
  const { nFaces, adjA, adjB } = topo;
  const parent = new Int32Array(nFaces);
  for (let f = 0; f < nFaces; f++) parent[f] = f;
  const find = (x) => { while (parent[x] !== x) x = parent[x] = parent[parent[x]]; return x; };
  for (let e = 0; e < adjA.length; e++) {
    const a = adjA[e], b = adjB[e];
    if (over[a] && over[b]) { const ra = find(a), rb = find(b); if (ra !== rb) parent[ra] = rb; }
  }
  for (let f = 0; f < nFaces; f++) parent[f] = over[f] ? find(f) : -1;
  return parent;
}

/**
 * The overhang faces `marks` leave bare in this pose (`result`, from analyze): a
 * Uint8Array over the faces, or null when they mark nothing. `patches`
 * (overhangPatches of result.over) when the caller already has them.
 */
export function bareMask(topo, result, marks, patches = null) {
  if (!marks?.length) return null;
  const over = result.over;
  const faces = markFaces(topo, marks);
  if (!faces.some((f) => f >= 0 && over[f])) return null;
  const root = patches ?? overhangPatches(topo, over);
  const roots = new Set();
  let areas = null;            // each patch's area, for a painted blocker's cap
  faces.forEach((f, i) => {
    if (f < 0 || !over[f]) return;
    const m = marks[i];
    if (m.length === 7) {
      // painted blockers (fins/blockers.js): this way up, and no bigger a patch
      const d = [m[3] - m[0], m[4] - m[1], m[5] - m[2]];
      const dot = (d[0] * result.up[0] + d[1] * result.up[1] + d[2] * result.up[2]) / Math.hypot(...d);
      if (!(dot > 0.9999)) return;
      if (!areas) {
        areas = new Map();
        for (let g = 0; g < topo.nFaces; g++) if (root[g] >= 0) areas.set(root[g], (areas.get(root[g]) ?? 0) + topo.area[g]);
      }
      if (areas.get(root[f]) > m[6] * 1.001 + 0.01) return;
    }
    roots.add(root[f]);
  });
  if (!roots.size) return null;
  const mask = new Uint8Array(topo.nFaces);
  for (let f = 0; f < topo.nFaces; f++) if (root[f] >= 0 && roots.has(root[f])) mask[f] = 1;
  return mask;
}

/** Area (mm2) of the faces `mask` marks. */
export function maskArea(topo, mask) {
  let a = 0;
  if (mask) for (let f = 0; f < topo.nFaces; f++) if (mask[f]) a += topo.area[f];
  return a;
}
