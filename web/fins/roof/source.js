/** Generation-local, exact XYZ view. Never freeze, weld, round or tag the input.
 * The shared flat array is immutable for spatial caches' WeakMap lifetime. Recreate
 * the context after a source/pose change; no cache is keyed by a mutable caller.
 */
import { eachCandidate, triIndex } from "../../triindex.js";

export function xyzTriangle(triangle) {
  if (!Array.isArray(triangle) || triangle.length !== 3) {
    throw new TypeError("Expected triangle");
  }
  return triangle.map((p) => {
    if (!p || p.length < 3 || ![p[0], p[1], p[2]].every(Number.isFinite)) {
      throw new TypeError("Expected finite XYZ");
    }
    return Object.freeze([p[0], p[1], p[2]]);
  });
}

export function triangleBounds(t) {
  return [
    Math.min(t[0][0], t[1][0], t[2][0]), Math.max(t[0][0], t[1][0], t[2][0]),
    Math.min(t[0][1], t[1][1], t[2][1]), Math.max(t[0][1], t[1][1], t[2][1]),
    Math.min(t[0][2], t[1][2], t[2][2]), Math.max(t[0][2], t[1][2], t[2][2]),
  ];
}

// Query inputs are read synchronously, never retained as cache keys. Observe the
// same finite XYZ triples in vertex order without freezing temporary points.
function queryBounds(triangle) {
  if (!Array.isArray(triangle) || triangle.length !== 3) {
    throw new TypeError("Expected triangle");
  }
  // Retain the original sparse-input validation/error ordering as well.
  if (!(0 in triangle) || !(1 in triangle) || !(2 in triangle)) {
    return triangleBounds(xyzTriangle(triangle));
  }
  let ax, ay, az, bx, by, bz, cx, cy, cz;
  for (let i = 0; i < 3; i++) {
    const p = triangle[i];
    if (!p || p.length < 3) throw new TypeError("Expected finite XYZ");
    const x = p[0], y = p[1], z = p[2];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      throw new TypeError("Expected finite XYZ");
    }
    // As in xyzTriangle, the snapshot reads follow finite validation. Keep
    // Math.min/max (rather than comparisons) for identical signed-zero bounds.
    if (i === 0) { ax = p[0]; ay = p[1]; az = p[2]; }
    else if (i === 1) { bx = p[0]; by = p[1]; bz = p[2]; }
    else { cx = p[0]; cy = p[1]; cz = p[2]; }
  }
  return [Math.min(ax, bx, cx), Math.max(ax, bx, cx),
    Math.min(ay, by, cy), Math.max(ay, by, cy),
    Math.min(az, bz, cz), Math.max(az, bz, cz)];
}

export function normalZ(t) {
  const a = t[1].slice(0, 3).map((v, k) => v - t[0][k]),
    b = t[2].slice(0, 3).map((v, k) => v - t[0][k]);
  const n = [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
  return n[2] / Math.hypot(...n);
}

// Only facets allocated by roofFacetSnapshot (also used by createRoofSource)
// enter this weak, generation-local
// data cache. A frozen caller object (possibly with getters) is not authority.
// These are exact arithmetic inputs, never a cached contact/clearance verdict.
const facetMetrics = new WeakMap();
export function sourceFacetMetrics(triangle) {
  const entry = facetMetrics.get(triangle);
  if (!entry) return null;
  if (!entry.value) {
    const a = triangle[1].map((v, k) => v - triangle[0][k]);
    const b = triangle[2].map((v, k) => v - triangle[0][k]);
    const plane = Object.freeze([
      a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2],
      a[0] * b[1] - a[1] * b[0],
    ]);
    entry.value = Object.freeze({ plane, normalZ: plane[2] / Math.hypot(...plane),
      bounds: Object.freeze(triangleBounds(triangle)) });
  }
  return entry.value;
}

/** Private geometry inputs, not proof authority. Sweep bands need the same
 * immutable facet arithmetic as source faces, but no adjacency or spatial index.
 * Always copy: arbitrary caller-frozen arrays/getters are not owned snapshots. */
export function roofFacetSnapshot(source) {
  const triangles = Object.freeze(source.map(t => Object.freeze(xyzTriangle(t))));
  for (const triangle of triangles) facetMetrics.set(triangle, { value: null });
  return triangles;
}

export function createRoofSource(source, excludedSupportFaces = null) {
  // Analysis face IDs are source IDs. Exclusion limits downward contact only:
  // keep every face in adjacency, collision queries and closed-source proofs.
  if (excludedSupportFaces !== null &&
      (excludedSupportFaces.length !== source.length ||
       !Array.from(excludedSupportFaces).every(v => v === 0 || v === 1))) {
    throw new RangeError("Expected one exclusion bit per source face");
  }
  const contactEligible = Object.freeze(Array.from(source, (_, f) =>
    excludedSupportFaces === null || excludedSupportFaces[f] === 0));
  const triangles = roofFacetSnapshot(source);
  // Stable identity also lets surfaceZsAt reuse its grid across construction/proof.
  const flat = Object.freeze(triangles.flat(2));
  const index = triangles.length ? triIndex(flat) : null;
  const boxes = triangles.map(triangleBounds);
  const neighbors = triangles.map(() => new Set()), edges = new Map();
  triangles.forEach((t, face) => {
    for (let k = 0; k < 3; k++) {
      const a = t[k].join(","), b = t[(k + 1) % 3].join(",");
      const key = a < b ? a + "|" + b : b + "|" + a;
      let owners = edges.get(key);
      if (!owners) edges.set(key, owners = []);
      owners.push(face);
    }
  });
  // Retain all incidences, including nonmanifold edges. This is adjacency, NOT
  // a closed-boundary certificate. No near-vertex welding/repair is permitted.
  for (const owners of edges.values()) {
    for (const a of owners) {
      for (const b of owners) {
        if (a !== b) neighbors[a].add(b);
      }
    }
  }
  const adjacency = Object.freeze(
    neighbors.map((s) => Object.freeze([...s].sort((a, b) => a - b))),
  );
  const validFace = (f) =>
    Number.isInteger(f) && f >= 0 && f < triangles.length;
  // Face-only surface queries need the same stable identity as whole-source
  // queries. Populate lazily and keep the map private to this snapshot.
  const faceFlats = new Map(), normals = [];
  function flatFace(face) {
    if (!validFace(face)) throw new RangeError("Invalid source face");
    if (!faceFlats.has(face)) {
      faceFlats.set(face, Object.freeze(triangles[face].flat()));
    }
    return faceFlats.get(face);
  }
  function patch(seeds, sign) {
    if (sign !== -1 && sign !== 1) {
      throw new RangeError("Expected roof/floor sign");
    }
    if (!seeds.every(validFace)) throw new RangeError("Invalid source face");
    const seen = new Set(), todo = [...seeds];
    while (todo.length) {
      const f = todo.pop();
      if (seen.has(f) || (sign === -1 && !contactEligible[f]) ||
          !((normals[f] ??= normalZ(triangles[f])) * sign > .7)) continue;
      seen.add(f);
      todo.push(...adjacency[f].filter((n) => !seen.has(n)));
    }
    return [...seen];
  }
  function query(triangle, radius = 0) {
    if (!Number.isFinite(radius) || radius < 0) {
      throw new RangeError("Invalid query radius");
    }
    const box = queryBounds(triangle), found = [];
    const xmin = box[0] - radius, xmax = box[1] + radius,
      ymin = box[2] - radius, ymax = box[3] + radius,
      zmin = box[4] - radius, zmax = box[5] + radius;
    if (index) {
      eachCandidate(
        index,
        xmin, xmax, ymin, ymax,
        (f) => {
          const b = boxes[f];
          if (
            b[0] <= xmax && b[1] >= xmin &&
            b[2] <= ymax && b[3] >= ymin &&
            b[4] <= zmax && b[5] >= zmin
          ) found.push(f);
        },
      );
    }
    // Original source order, ALL possible pairs, including non-owning ceilings
    // and sidewalls. Callers must still run their exact clearance predicates.
    return found.sort((a, b) => a - b);
  }
  return Object.freeze({ triangles, flat, flatFace, adjacency, contactEligible, patch, query });
}
