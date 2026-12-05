/** Finite affine interface proofs, independent of construction and clearance.
 * These are NOT collision, seating, closed-solid or root certificates. In
 * particular, a complete ceiling must never exempt an unrelated nearby pair.
 * Polygon-local compensated area preserves the frozen proof tolerances under
 * translations, including vertical projected facets.
 */
import { normalZ, xyzTriangle, sourceFacetMetrics, triangleBounds } from "./source.js";
export const ROOF_EPS = 1e-7;
const E = ROOF_EPS;
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (
  a,
  b,
) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
// Accumulate in a polygon-local frame: world-coordinate shoelace products can
// turn vertical projections into spurious positive areas after translation.
// This changes no coverage, overlap, clearance or geometric tolerances.
export const area = (p) => {
  if (p.length < 3) return 0;
  const [x, y] = p[0];
  let sum = 0, correction = 0;
  for (let i = 1; i < p.length - 1; i++) {
    const a = p[i],
      b = p[i + 1],
      term = (a[0] - x) * (b[1] - y) - (a[1] - y) * (b[0] - x);
    const adjusted = term - correction, next = sum + adjusted;
    correction = (next - sum) - adjusted;
    sum = next;
  }
  return Math.abs(sum) / 2;
};
const plane = t => cross(sub(t[1], t[0]), sub(t[2], t[0]));
const planeReading = (t, n, p) => Math.abs(n[2]) < 1e-12
  ? null
  : t[0][2] - (n[0] * (p[0] - t[0][0]) + n[1] * (p[1] - t[0][1])) / n[2];
export const planeZ = (t, p) => planeReading(t, plane(t), p);
export function clip(subject, triangle) {
  let out = subject.map((p) => p.slice(0, 2));
  const t = triangle; // Read only XY; never retain/mutate caller points.
  const orient = (a, b, p) =>
    (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
  const sign = Math.sign(orient(t[0], t[1], t[2]));
  if (!sign) return [];
  for (let k = 0; k < 3 && out.length; k++) {
    const a = t[k], b = t[(k + 1) % 3], input = out;
    out = [];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    for (let i = 0; i < input.length; i++) {
      const p = input[i],
        q = input[(i + 1) % input.length],
        u = sign * (dx * (p[1] - a[1]) - dy * (p[0] - a[0])),
        v = sign * (dx * (q[1] - a[1]) - dy * (q[0] - a[0]));
      if (u >= 0) out.push(p);
      if ((u < 0 && v > 0) || (u > 0 && v < 0)) {
        const f = u / (u - v);
        out.push([p[0] + f * (q[0] - p[0]), p[1] + f * (q[1] - p[1])]);
      }
    }
  }
  return out;
}
// An affine gap reaches its extrema at the vertices of each clipped cell. Coverage
// and overlap checks prevent holes and multilayer patches from being certified.
export function proveTriangle(t, source, ids, gap, sign) {
  if (!Number.isFinite(gap) || gap < 0 || (sign !== -1 && sign !== 1)) {
    throw new RangeError("Invalid interface gap/sign");
  }
  xyzTriangle(t);
  if (
    !ids.length || new Set(ids).size !== ids.length ||
    ids.some((f) =>
      !Number.isInteger(f) || !source[f] || !((sourceFacetMetrics(source[f])?.normalZ ?? normalZ(source[f])) * sign > .7)
    )
  ) return { valid: false, reason: "invalid-interface-owners" };
  const total = area(t), cells = [], polygons = [];
  if (total < 1e-12) {
    return { valid: false, reason: "vertical-or-degenerate-interface" };
  }
  let covered = 0, min = Infinity, supportPlane;
  const bounds = triangleBounds(t);
  for (const face of ids) {
    const metrics = sourceFacetMetrics(source[face]);
    // Strict XY disjointness only. Touching bounds still run the original clip;
    // all owner normals above are checked even when their projections miss.
    if (metrics && (bounds[1] < metrics.bounds[0] || metrics.bounds[1] < bounds[0] ||
        bounds[3] < metrics.bounds[2] || metrics.bounds[3] < bounds[2])) continue;
    const poly = clip(t, source[face]), a = area(poly);
    if (a < 1e-14) continue;
    covered += a;
    // Identical plane arithmetic, once per read-only facet rather than once per
    // cell vertex. Retain the clipped polygon for the same all-pair overlap test.
    const sourcePlane = metrics?.plane ?? plane(source[face]);
    supportPlane ??= plane(t);
    const readings = poly.map((p) => ({
      p,
      sourceZ: planeReading(source[face], sourcePlane, p),
      supportZ: planeReading(t, supportPlane, p),
    }));
    polygons.push(poly);
    const g = Math.min(...readings.map((q) => sign * (q.supportZ - q.sourceZ)));
    min = Math.min(min, g);
    cells.push({ face, area: a, minGap: g, vertices: readings });
  }
  const coverage = Math.abs(covered - total) <= E * E + total * 1e-10;
  let overlap = false;
  for (let i = 0; i < cells.length; i++) {
    for (let j = 0; j < i; j++) {
      if (
        area(clip(polygons[i], source[cells[j].face])) >
          E * E + total * 1e-10
      ) overlap = true;
    }
  }
  return {
    valid: coverage && !overlap && min >= gap - E,
    reason: !coverage
      ? "uncovered-interface"
      : overlap
      ? "overlapping-source-projections"
      : min < gap - E
      ? "below-required-gap"
      : "complete-triangle-envelope",
    total,
    covered,
    minGap: min,
    cells,
  };
}

const domain = [[0, 0], [1, 0], [0, 1]];
const point = (t, p) =>
  t[0].slice(0, 3).map((v, k) =>
    v + p[0] * (t[1][k] - v) + p[1] * (t[2][k] - v)
  );
function half(poly, values, sign = 1) {
  const value = (p) =>
    sign *
    (values[0] + p[0] * (values[1] - values[0]) +
      p[1] * (values[2] - values[0]));
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i],
      b = poly[(i + 1) % poly.length],
      u = value(a),
      v = value(b);
    if (u >= 0) out.push(a);
    if ((u < 0 && v > 0) || (u > 0 && v < 0)) {
      const f = u / (u - v);
      out.push(a.map((x, k) => x + f * (b[k] - x)));
    }
  }
  return out;
}
export function proveCapFacet(t, source, ids, gap) {
  if (!Number.isFinite(gap) || gap < 0) {
    throw new RangeError("Invalid ceiling gap");
  }
  xyzTriangle(t);
  if (
    !ids.length || new Set(ids).size !== ids.length ||
    ids.some((f) => !Number.isInteger(f) || !source[f])
  ) return { valid: false, reason: "invalid-interface-owners" };

  let remaining = [domain], cells = [], minGap = Infinity;
  for (const face of ids) {
    const roof = source[face], n = normalZ(roof);
    if (!(n < -.7)) return { valid: false, reason: "non-ceiling-owner" };
    const cuts = roof.map((a, i) => {
      const b = roof[(i + 1) % 3];
      return t.map((p) =>
        -((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]))
      );
    });
    // If two projected owners cover the same parameter region they must describe
    // the same height there (e.g. a vertical facet exactly below a shared edge).
    const whole = cuts.reduce((p, c) => half(p, c), domain);
    if (area(whole) > 0) {
      for (const old of cells) {
        const overlap = cuts.reduce((p, c) => half(p, c), old.parameters);
        if (
          area(overlap) > 0 && overlap.some((p) =>
            Math.abs(
              planeZ(roof, point(t, p)) - planeZ(source[old.face], point(t, p)),
            ) > E
          )
        ) return { valid: false, reason: "overlapping-ceiling-heights" };
      }
    }
    const next = [];
    for (const poly of remaining) {
      let inside = poly;
      for (const cut of cuts) {
        // A zero restriction is the entire domain, not two overlapping halfplanes.
        if (cut.every((v) => v === 0)) continue;
        const outside = half(inside, cut, -1);
        if (area(outside) > 0) next.push(outside);
        inside = half(inside, cut);
        if (!inside.length) break;
      }
      if (area(inside) > 0) {
        const vertices = inside.map((p) => {
            const support = point(t, p);
            return { support, sourceZ: planeZ(roof, support) };
          }),
          g = Math.min(...vertices.map((v) => v.sourceZ - v.support[2]));
        minGap = Math.min(minGap, g);
        cells.push({ face, parameters: inside, vertices, minGap: g });
      }
    }
    remaining = next;
  }
  const uncovered = remaining.reduce((s, p) => s + area(p), 0);
  return {
    valid: uncovered <= 1e-14 && Number.isFinite(minGap) && minGap >= gap - E,
    reason: uncovered > 1e-14
      ? "uncovered-finite-ceiling"
      : minGap < gap - E
      ? "below-required-gap"
      : "complete-parameter-envelope",
    uncovered,
    minGap,
    cells,
  };
}
