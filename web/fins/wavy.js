/**
 * WAVY FINS, the Auto and Full pass (`opts.wavyFins`, off by default): bends each built
 * wall's body into a wave (prop/wave.js) once everything is placed, so which walls
 * stand, what they hold and their tines are the flat build's. A wall whose wave would
 * come within sideClear of the part or of another support stays flat, but for what they
 * share flat already: a cross fin's crossing, and feet that overlap on the plate. Runs before the tall-wall ribs (tall.js), which then stand on the bent body.
 */
import { PROP } from '../prop/config.js';
import { waveWall } from '../prop/wave.js';
import { floorAt, planGrid } from './tall.js';
import { seatedPartTris } from './seating.js';

/** Where the bed pad lies, as 0.5 mm plan cells: fn(vs) -> does anything of `vs` low enough
 *  to meet it come within sideClear? Its mesh is far too fine to compare triangle by
 *  triangle (230k on a big plate: ten seconds), and only a foot can reach it. */
export function padUnder(pad) {
  const CELL = 0.5, cells = new Set();
  let top = 0;
  const each = (a, b, c, m, fn) => {
    const x1 = Math.floor((Math.max(a[0], b[0], c[0]) + m) / CELL), y1 = Math.floor((Math.max(a[1], b[1], c[1]) + m) / CELL);
    for (let i = Math.floor((Math.min(a[0], b[0], c[0]) - m) / CELL); i <= x1; i++) {
      for (let j = Math.floor((Math.min(a[1], b[1], c[1]) - m) / CELL); j <= y1; j++) if (fn((i + 32768) * 65536 + j + 32768)) return true;
    }
    return false;
  };
  for (let n = 0; n + 2 < pad.length; n += 3) {
    top = Math.max(top, pad[n][2], pad[n + 1][2], pad[n + 2][2]);
    each(pad[n], pad[n + 1], pad[n + 2], 0, (k) => { cells.add(k); return false; });
  }
  return (vs) => {
    for (let n = 0; n + 2 < vs.length; n += 3) {
      if (Math.min(vs[n][2], vs[n + 1][2], vs[n + 2][2]) > top + PROP.sideClear) continue;
      if (each(vs[n], vs[n + 1], vs[n + 2], PROP.sideClear, (k) => cells.has(k))) return true;
    }
    return false;
  };
}

/** Where two contact lines cross in plan, [x, y, how far along the first they stay met],
 *  or null. An end up to 1 mm short of the other line meets it too (a T). */
function crossing(l, m) {
  if (!(l?.length > 1 && m?.length > 1)) return null;
  const a = l[0], b = l.at(-1), dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy);
  for (let i = 0; i + 1 < m.length; i++) {
    const p = m[i], ex = m[i + 1][0] - p[0], ey = m[i + 1][1] - p[1], el = Math.hypot(ex, ey), det = dx * ey - dy * ex;
    if (!el || Math.abs(det) < 0.1 * len * el) continue;   // under 6 degrees: side by side, not across
    const t = ((p[0] - a[0]) * ey - (p[1] - a[1]) * ex) / det, u = ((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / det;
    const tol = 1 / len, tolU = (i === 0 && u < 0) || (i === m.length - 2 && u > 1) ? 1 / el : 1e-9;
    if (t < -tol || t > 1 + tol || u < -tolU || u > 1 + tolU) continue;
    return [a[0] + dx * t, a[1] + dy * t, (PROP.footMax + 1.5) / Math.max(0.3, Math.abs(det) / (len * el))];
  }
  return null;
}

/**
 * The test a bent wall's neighbours put to it: fn(moved, flat) -> clear? `grid` holds
 * them tagged (`own` this wall's tag), `lineOf(tag)` is a tag's contact line. Bodies may
 * meet only round a crossing the flat walls have; feet only where the flat feet did.
 * Judged by place, not by neighbour: walls whose feet overlap still keep their bodies apart.
 */
export function waveRoom(grid, own, line, lineOf, onPad = () => false) {
  const at = new Map();
  const cross = (tag) => { if (!at.has(tag)) at.set(tag, crossing(line, lineOf(tag))); return at.get(tag); };
  const footTop = PROP.baseH + 0.01;
  return (moved, flat) => {
    if (onPad(moved) && !onPad(flat)) return false;
    const feet = new Set();                         // whose feet the flat foot overlaps
    const low = [];
    for (let n = 0; n + 2 < flat.length; n += 3) if (Math.max(flat[n][2], flat[n + 1][2], flat[n + 2][2]) <= footTop) low.push(flat[n], flat[n + 1], flat[n + 2]);
    grid.meets(low, own, (tag) => { feet.add(tag); return true; });
    return !grid.meets(moved, own, (tag, x, y, z) => {
      if (z <= footTop && feet.has(tag)) return true;
      const c = cross(tag);
      return !!c && Math.hypot(x - c[0], y - c[1]) <= c[2];
    });
  };
}

/** Swap the vertices of some ranges of `built.triangles`, moving every record's ranges. */
function swapRanges(built, swaps) {
  swaps.sort((p, q) => p.from - q.from);
  const out = [], marks = [];   // marks: [old index, new index - old index] from there on
  let at = 0;
  for (const w of swaps) {
    for (; at < w.from; at++) out.push(built.triangles[at]);
    for (const p of w.tris) out.push(p);
    at = w.to;
    marks.push([w.to, out.length - w.to]);
  }
  for (; at < built.triangles.length; at++) out.push(built.triangles[at]);
  const move = (i) => { let d = 0; for (const [from, by] of marks) { if (from > i) break; d = by; } return i + d; };
  built.triangles = out;
  // props and fins may share a ranges array: each is replaced, never edited
  for (const list of new Set([built.fins, built.props])) {
    for (const r of list ?? []) if (r.triRanges) r.triRanges = r.triRanges.map(([a, b]) => [move(a), move(b)]);
  }
}

/** Wave the walls of `built` in place; `built.wavy` says how many of its walls did. */
export function waveWalls(topo, result, rot, built, areas = null) {
  const fins = built.fins ?? [], walls = fins.filter((f) => f.kind === 'prop' && f.triRanges?.length);
  built.wavy = { waved: 0, walls: walls.length };
  if (!walls.length) return built;
  const tris = seatedPartTris(topo, rot, result.offset), part = { topo, rot, offset: result.offset };
  const grid = planGrid(areas), soup = (f) => f.triRanges.flatMap(([a, b]) => built.triangles.slice(a, b));
  const flat = new Map(fins.map((f) => [f, f.triRanges ? soup(f) : []]));
  for (const [f, vs] of flat) grid.add(vs, f);
  const onPad = built.padTriangles?.length ? padUnder(built.padTriangles) : () => false;
  // the ribs and ties of the fill pass (fill.js): in the ranges after their wall's own
  const tied = planGrid();
  for (const f of fins) for (const [a, b] of f.triRanges?.slice(1) ?? []) tied.add(built.triangles.slice(a, b), f);
  const swaps = [];
  for (const f of walls) {
    if (f.triRanges.length !== 1) continue;    // ribs or ties built on it already
    if (tied.meets(flat.get(f), f, () => false)) continue;   // a tie lands on it: bent, it would let go
    const room = waveRoom(grid, f, f.line, (g) => g.line, onPad);
    const w = waveWall(flat.get(f), f.line, f.line?.map((p) => floorAt(tris, p, 0)), part,
      (moved) => room(moved, flat.get(f)));
    if (!w) continue;
    grid.add(w.moved, f);
    f.wave = { amp: w.amp, shift: f.line.map((p) => w.shift(p[0], p[1])) };
    swaps.push({ from: f.triRanges[0][0], to: f.triRanges[0][1], tris: w.tris });
    built.wavy.waved++;
  }
  if (swaps.length) swapRanges(built, swaps);
  return built;
}
