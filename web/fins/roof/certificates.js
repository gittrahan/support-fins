/** Generation-scoped finite ceiling certificates. No global registry or source
 * JSON snapshots. This certificate proves ONLY the stated finite ceiling gap;
 * it cannot stand in for boundary, root, collision or protected-hole validation.
 */
import { xyzTriangle } from "./source.js";
import { proveCapFacet } from "./envelope.js";

export function roofCeilingCertificates(source) {
  const issued = new WeakMap();
  function certify(part, faces, gap) {
    const ids = [...new Set(faces)], allowed = new Set(ids), seen = new Set();
    const no = (reason) => Object.freeze({ valid: false, reason });
    if (
      !ids.length ||
      ids.some((f) => !Number.isInteger(f) || !source.triangles[f])
    ) return no("invalid-ceiling-owner");
    if (ids.some((f) => !source.contactEligible[f])) {
      return no("ineligible-ceiling-owner");
    }
    const todo = [ids[0]];
    while (todo.length) {
      const f = todo.pop();
      if (seen.has(f)) continue;
      seen.add(f);
      for (const neighbor of source.adjacency[f]) {
        if (allowed.has(neighbor) && !seen.has(neighbor)) todo.push(neighbor);
      }
    }
    if (seen.size !== ids.length) return no("disconnected-ceiling-owner");
    if (!part.length) return no("missing-cap");
    const triangles = part.map((t) => Object.freeze(xyzTriangle(t)));
    let minGap = Infinity;
    const owners = new Set();
    for (const t of triangles) {
      const proof = proveCapFacet(t, source.triangles, ids, gap);
      if (!proof.valid) return no(proof.reason);
      minGap = Math.min(minGap, proof.minGap);
      for (const cell of proof.cells) owners.add(cell.face);
    }
    const certificate = Object.freeze({
      valid: true,
      reason: "whole-cap-finite-ceiling",
      gap,
      minGap,
      owners: Object.freeze([...owners].sort((a, b) => a - b)),
    });
    issued.set(certificate, Object.freeze(triangles));
    return certificate;
  }
  function matches(certificate, part, gap) {
    const triangles = issued.get(certificate);
    return !!triangles && gap === certificate.gap &&
      part.length === triangles.length &&
      triangles.every((t, i) =>
        part[i]?.length === 3 &&
        t.every((p, j) => p.every((v, k) => part[i][j]?.[k] === v))
      );
  }
  return Object.freeze({ certify, matches });
}
