import { roofSupportOwners } from './support-ownership.js';
import { closedRoofBoundary, pairContact, roofBoundarySnapshot } from './boundary.js';
import { E, I, O, topology, insidePart } from './geometry.js';

const scope = 'generated-support-overlaps';
const refuse = reason => ({ valid: false, scope, reason });
const snapshot = roofBoundarySnapshot;
function bounds(triangles) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const t of triangles) for (const p of t) for (let k = 0; k < 3; k++) {
    lo[k] = Math.min(lo[k], p[k]);
    hi[k] = Math.max(hi[k], p[k]);
  }
  return Object.freeze({ lo: Object.freeze(lo), hi: Object.freeze(hi) });
}
const overlapsBounds = (a, b) => a.lo.every((v, k) =>
  v <= b.hi[k] + E && b.lo[k] <= a.hi[k] + E);
const positive = proof => proof.valid && proof.components.length > 0 &&
  proof.components.every(c => Number.isFinite(c.volume) && c.volume > 0);
function boundaryContact(a, b) {
  for (const triangle of a.source.triangles) {
    for (const id of b.source.query(triangle, E)) {
      if (pairContact(triangle, b.source.triangles[id])) return true;
    }
  }
  return false;
}
const containsComponent = (top, proof) => proof.components.some(({ point }) =>
  insidePart(top, I, O, ...point));

/**
 * Checks ONLY overlaps with generated support constituents of this exact build.
 * It proves neither source-model clearance nor attachment to a root. Results are
 * diagnostic verdicts, NOT proof tokens authorizing a later append: each call
 * rechecks ownership and proves the candidate's current XYZ anew.
 *
 * Unknown geometry is deliberately conservative: only aggregate bounds disjoint
 * from the candidate exclude it. Disjoint individual faces cannot exclude an
 * enclosing volume. Likewise an invalid owner with overlapping bounds is refused
 * without running containment on its unproved mesh.
 */
export function createRoofMergeContext(capture) {
  // Private immutable snapshots only; no current/live triangles enter the cache.
  const cache = new WeakMap();
  return Object.freeze({
    validate(candidateTriangles, currentBuilt) {
      const ownership = roofSupportOwners(capture, currentBuilt);
      if (!ownership.valid) return refuse(`ownership: ${ownership.reason || 'invalid capture'}`);
      if (ownership.groups.some(g => g.changed)) return refuse('changed generated support');
      if (!Array.isArray(candidateTriangles) || !candidateTriangles.length ||
          !candidateTriangles.every(t => Array.isArray(t) && t.length === 3 &&
            t.every(p => p && p.length >= 3 && [p[0], p[1], p[2]].every(Number.isFinite)))) {
        return refuse('candidate: expected finite triangles');
      }
      const candidate = closedRoofBoundary(snapshot(candidateTriangles));
      if (!positive(candidate)) return refuse(`candidate: ${candidate.reason || 'not closed positive'}`);
      const candidateBounds = bounds(candidate.source.triangles);
      if (ownership.unknown.length && overlapsBounds(candidateBounds, bounds(ownership.unknown))) {
        return refuse('unknown geometry bounds overlap candidate');
      }
      let candidateTop, overlaps = 0;
      for (const group of ownership.groups) {
        let owner = cache.get(group.owner);
        if (!owner) {
          const triangles = snapshot(group.triangles);
          owner = { triangles, bounds: bounds(triangles) };
          cache.set(group.owner, owner);
        }
        if (!overlapsBounds(candidateBounds, owner.bounds)) continue;
        owner.proof ??= closedRoofBoundary(owner.triangles);
        if (!positive(owner.proof)) {
          return refuse(`generated support: ${owner.proof.reason || 'not closed positive'}`);
        }
        let intersects = boundaryContact(candidate, owner.proof);
        if (!intersects) {
          owner.top ??= topology(owner.proof.source.triangles);
          candidateTop ??= topology(candidate.source.triangles);
          intersects = containsComponent(owner.top, candidate) ||
            containsComponent(candidateTop, owner.proof);
        }
        if (intersects) overlaps++;
      }
      return { valid: true, scope, overlaps };
    },
  });
}
