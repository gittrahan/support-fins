/**
 * Keep out (local issue 084, GitHub #531): areas of the plate the user drew, where no
 * support may stand, at any height -- a hole a screwdriver needs, a face to stay clean,
 * room for a second part. Unlike Leave bare (leavebare.js) the overhang above is still
 * wanted: walls beside the area hold what they can reach, and what stays red counts as
 * bare.
 *
 * An area is four corners and an up direction, both in the topology's own frame (as a
 * drawn wall's ends and Leave bare's marks are), so it turns with the part about Z. It
 * is an area of the PLATE, so it only means something while that `up` still points up:
 * in a tilted pose it is skipped (the page drops it: ui/keepout.js).
 *
 * buildFins turns them into plan polygons once (`opts.areas`), and every builder stays
 * out of those: traced fins stop short along their path (traced.js, nearKeepOut), the
 * fill, its rows, ribs and ties through their collision grid (fill.js boxGrid), Auto's
 * region walls by their stations (prop.js), wedges (wedges.js) and sway braces
 * (sway.js) by their own. dropInside, last, checks the triangles themselves. The bed
 * pad is not a support that stands beside the part, and is left alone.
 * Pure, no DOM: the page and the Worker both import it.
 */

import { PROP } from '../prop/config.js';
import { footFor } from '../prop/sweep.js';

const UP_TOL = 1e-3;     // 1 - cos: about 2.5 degrees; a ring drag snaps 5
const turn = (r, x, y, z) => [r[0] * x + r[3] * y + r[6] * z, r[1] * x + r[4] * y + r[7] * z, r[2] * x + r[5] * y + r[8] * z];
const point = (p) => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite);

/** Is `areas` a list of areas (what opts.keepOut takes)? */
export const validAreas = (areas) => Array.isArray(areas)
  && areas.every((a) => a && Array.isArray(a.corners) && a.corners.length === 4 && a.corners.every(point) && point(a.up));

/** Does the area still lie on the plate in this pose? */
export const areaLevel = (area, rot) => turn(rot, ...area.up)[2] > 1 - UP_TOL;

/** The areas as plan polygons ([[x, y] x 4], counter-clockwise) in the seated frame of
 *  this pose; null when none applies, so a build without them takes no new path. */
export function seatedAreas(areas, rot, offset) {
  const out = [];
  for (const a of areas ?? []) {
    if (!areaLevel(a, rot)) continue;
    const poly = a.corners.map((c) => { const q = turn(rot, ...c); return [q[0] + offset.x, q[1] + offset.y]; });
    let s = 0;
    for (let i = 0; i < 4; i++) { const p = poly[i], q = poly[(i + 1) % 4]; s += p[0] * q[1] - q[0] * p[1]; }
    if (Math.abs(s) < 1e-6) continue;
    out.push(s < 0 ? poly.reverse() : poly);
  }
  return out.length ? out : null;
}

/** Distance in plan from (x, y) to a convex polygon: 0 inside it. */
function planGap(x, y, poly) {
  let inside = true, best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const [ax, ay] = poly[i], [bx, by] = poly[(i + 1) % poly.length], dx = bx - ax, dy = by - ay;
    if (dx * (y - ay) - dy * (x - ax) < 0) inside = false;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
    best = Math.min(best, Math.hypot(x - ax - dx * t, y - ay - dy * t));
  }
  return inside ? 0 : best;
}

/** Is plan point (x, y) in one of `areas`, or within `need` of one? */
export const nearArea = (x, y, areas, need = 0) => areas.some((poly) => planGap(x, y, poly) <= need);

// Do two convex plan polygons overlap (more than touch)? Separating axes: each one's edges.
function overlap(P, Q) {
  for (const [A, B] of [[P, Q], [Q, P]]) {
    for (let i = 0; i < A.length; i++) {
      const p = A[i], q = A[(i + 1) % A.length], nx = q[1] - p[1], ny = p[0] - q[0];
      const l = Math.hypot(nx, ny);
      if (l < 1e-9) continue;                 // a wall face is a line in plan: a flat triangle
      let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
      for (const v of A) { const d = (v[0] * nx + v[1] * ny) / l; a0 = Math.min(a0, d); a1 = Math.max(a1, d); }
      for (const v of B) { const d = (v[0] * nx + v[1] * ny) / l; b0 = Math.min(b0, d); b1 = Math.max(b1, d); }
      if (a1 <= b0 + 1e-6 || b1 <= a0 + 1e-6) return false;
    }
  }
  return true;
}

/** Does the plan box [x0, y0, x1, y1] overlap an area? */
export const boxInAreas = (x0, y0, x1, y1, areas) => {
  const box = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  return areas.some((poly) => overlap(poly, box));
};

/** Does any triangle of `tris` (a vertex list, from..to) stand over or in an area? */
export function trisInAreas(tris, areas, from = 0, to = tris.length) {
  const boxes = areas.map((poly) => [Math.min(...poly.map((p) => p[0])), Math.min(...poly.map((p) => p[1])),
    Math.max(...poly.map((p) => p[0])), Math.max(...poly.map((p) => p[1]))]);
  for (let i = from; i + 2 < to; i += 3) {
    const a = tris[i], b = tris[i + 1], c = tris[i + 2];
    for (let k = 0; k < areas.length; k++) {
      const [x0, y0, x1, y1] = boxes[k];
      if (Math.max(a[0], b[0], c[0]) <= x0 || Math.min(a[0], b[0], c[0]) >= x1
        || Math.max(a[1], b[1], c[1]) <= y0 || Math.min(a[1], b[1], c[1]) >= y1) continue;
      if (overlap(areas[k], [a, b, c])) return true;
    }
  }
  return false;
}

/** How far a wall whose top is at height z reaches to each side at the plate: its flange,
 *  or a low wall's wider brim, and a hair. What its stations keep off an area by. */
export const footReach = (z) => {
  if (!Number.isFinite(z)) return Math.max(PROP.footMax, PROP.squatBrimW) + 0.1;
  const h = z - PROP.gap;
  return (h < PROP.minHeight ? Math.max(footFor(h), PROP.squatBrimW) : footFor(h)) + 0.1;
};

/** `lines` (station lists) cut to the stretches further than `need(station)` from every
 *  area, each piece carrying its line's own marks (rim, turned...). */
export function clipLines(lines, areas, need) {
  const marks = (from, to) => { for (const k of Object.keys(from)) if (!/^\d+$/.test(k)) to[k] = from[k]; return to; };
  const out = [];
  for (const line of lines) {
    const clear = line.map((p) => !nearArea(p[0], p[1], areas, need(p)));
    if (clear.every(Boolean)) { out.push(line); continue; }
    for (let i = 0, s = -1; i <= line.length; i++) {
      if (i < line.length && clear[i]) { if (s < 0) s = i; continue; }
      if (s >= 0 && i - s > 1) out.push(marks(line, line.slice(s, i)));
      s = -1;
    }
  }
  return marks(lines, out);
}

/**
 * The last check, on the triangles themselves: a fin with any of its own wall in an
 * area goes, and a rib or tie (the ranges after a wall's first) goes by itself. In
 * place, `built.keptOut` the count. The builders stay out on their own, so this finds
 * nothing unless one of them missed.
 */
export function dropInside(built, areas) {
  const gone = [], fins = [];
  let dropped = 0;
  for (const f of built.fins ?? []) {
    const bad = (f.triRanges ?? []).map(([a, b]) => trisInAreas(built.triangles, areas, a, b));
    if (!bad.some(Boolean)) { fins.push(f); continue; }
    dropped++;
    if (bad[0]) { gone.push(...f.triRanges); continue; }
    gone.push(...f.triRanges.filter((_, i) => bad[i]));
    fins.push({ ...f, triRanges: f.triRanges.filter((_, i) => !bad[i]) });
  }
  built.keptOut = dropped;
  if (!dropped) return built;
  gone.sort((p, q) => p[0] - q[0]);
  const out = [];
  let at = 0;
  for (const [a, b] of gone) { for (; at < a; at++) out.push(built.triangles[at]); at = Math.max(at, b); }
  for (; at < built.triangles.length; at++) out.push(built.triangles[at]);
  const starts = new Set(gone.map(([a]) => a));
  const move = (i) => { let d = 0; for (const [a, b] of gone) if (b <= i) d += b - a; return i - d; };
  const moved = (list) => list.map((r) => (r.triRanges
    ? { ...r, triRanges: r.triRanges.filter(([a]) => !starts.has(a)).map(([a, b]) => [move(a), move(b)]) } : r));
  const n0 = built.fins.length;
  built.tines = Math.max(0, (built.tines ?? 0) - built.fins.reduce((s, f) => s + (f.tines ?? 0), 0) + fins.reduce((s, f) => s + (f.tines ?? 0), 0));
  built.fins = moved(fins);
  built.props = moved(built.props ?? []).filter((q) => !q.triRanges || q.triRanges.length);
  if (built.braceCount) built.braceCount = Math.max(0, built.braceCount - (n0 - fins.length));
  if (built.propCount) built.propCount = Math.max(0, built.propCount - (n0 - fins.length));
  built.triangles = out;
  delete built.bareMeasured;      // measured with the walls that went
  return built;
}
