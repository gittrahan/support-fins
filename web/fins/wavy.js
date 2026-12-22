/**
 * WAVY FINS, the Auto and Full pass (`opts.wavyFins`, off by default): bends each built
 * wall's body into a wave (prop/wave.js) once everything is placed, so which walls
 * stand, what they hold and their tines are the flat build's. A wall whose wave would
 * come within sideClear of the part, or touch a support it didn't touch flat, stays
 * flat. Runs before the tall-wall ribs (tall.js), which then stand on the bent body.
 */
import { PROP } from '../prop/config.js';
import { waveWall } from '../prop/wave.js';
import { floorAt, planGrid } from './tall.js';
import { seatedPartTris } from './seating.js';

/** Where the bed pad lies, as 0.5 mm plan cells: fn(vs) -> does anything of `vs` low enough
 *  to meet it come within sideClear? Its mesh is far too fine to compare triangle by
 *  triangle (230k on a big plate: ten seconds), and only a foot can reach it. */
function padUnder(pad) {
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
export function waveWalls(topo, result, rot, built) {
  const fins = built.fins ?? [], walls = fins.filter((f) => f.kind === 'prop' && f.triRanges?.length);
  built.wavy = { waved: 0, walls: walls.length };
  if (!walls.length) return built;
  const tris = seatedPartTris(topo, rot, result.offset), part = { topo, rot, offset: result.offset };
  const grid = planGrid(), soup = (f) => f.triRanges.flatMap(([a, b]) => built.triangles.slice(a, b));
  const flat = new Map(fins.map((f) => [f, f.triRanges ? soup(f) : []]));
  for (const [f, vs] of flat) grid.add(vs, f);
  const onPad = built.padTriangles?.length ? padUnder(built.padTriangles) : () => false;
  const swaps = [];
  for (const f of walls) {
    if (f.triRanges.length !== 1) continue;    // ribs or ties built on it already
    let met = null;                            // what the flat wall touches: its cross fins
    const w = waveWall(flat.get(f), f.line, f.line?.map((p) => floorAt(tris, p, 0)), part, (moved) => {
      if (onPad(moved) && !onPad(flat.get(f))) return false;
      met ??= grid.touching(flat.get(f), f);
      return [...grid.touching(moved, f)].every((g) => met.has(g));
    });
    if (!w) continue;
    grid.add(w.moved, f);
    f.wave = { amp: w.amp, shift: f.line.map((p) => w.shift(p[0], p[1])) };
    swaps.push({ from: f.triRanges[0][0], to: f.triRanges[0][1], tris: w.tris });
    built.wavy.waved++;
  }
  if (swaps.length) swapRanges(built, swaps);
  return built;
}
