/**
 * Painted support blockers from a slicer 3MF, as Leave bare marks (fins/leavebare.js).
 *
 * Leave bare takes a whole overhang patch, so a blocker is only carried over when
 * it covers essentially all of one: a dab on a big ceiling must not leave the rest
 * of it unsupported. The others are counted, and the page says they weren't applied.
 *
 * A carried mark is [px, py, pz, qx, qy, qz, area]: the point, a second point a
 * step "up" from it in the pose it was read in, and the patch's area. It holds only
 * that way up and only while the patch is no larger, so neither a turn nor a lower
 * overhang threshold can stretch it over faces that weren't painted. (Two points,
 * not a direction, so a saved session moves it like any other point.) Pure.
 */
import { overhangPatches } from './leavebare.js';

export const BLOCKER = {
  whole: 0.99,   // share of a patch's area that must be painted
  most: 64,      // marks: each costs a nearest-face search on every new topology
};
const STEP = 10; // mm to the "up" point: long enough that rounding can't tilt it

/**
 * @param painted per face, the share of it painted as a blocker (0..1)
 * @param result  analyze()'s result for the pose the file was read in
 * @returns { marks, skipped, over }: patches carried as marks, patches painted only
 *          in part, and whole ones past BLOCKER.most; the last two keep their support
 */
export function blockerMarks(topo, result, painted) {
  const root = overhangPatches(topo, result.over), by = new Map();
  for (let f = 0; f < topo.nFaces; f++) {
    if (root[f] < 0) continue;
    let g = by.get(root[f]);
    if (!g) by.set(root[f], (g = { area: 0, painted: 0, face: -1, faceArea: 0 }));
    const a = topo.area[f], share = painted[f] || 0;
    g.area += a;
    g.painted += a * share;
    // the mark stands on the biggest face painted all over
    if (share >= BLOCKER.whole && a > g.faceArea) { g.face = f; g.faceArea = a; }
  }
  const touched = [...by.values()].filter((g) => g.painted > 0);
  const all = touched.filter((g) => g.face >= 0 && g.painted >= BLOCKER.whole * g.area)
    .sort((a, b) => b.area - a.area);
  const whole = all.slice(0, BLOCKER.most);
  const P = topo.pos, up = result.up;
  const marks = whole.map(({ face, area }) => {
    const o = face * 9;
    const p = [0, 1, 2].map((k) => (P[o + k] + P[o + 3 + k] + P[o + 6 + k]) / 3);
    return [...p, ...p.map((v, k) => v + STEP * up[k]), area];
  });
  return { marks, skipped: touched.length - all.length, over: all.length - whole.length };
}
