/**
 * WAVY FINS -- a straight wall's body bent into a gentle wave, like corrugated card.
 *
 * A tall wall sways because it is a 0.6-1 mm sheet: across its thin side it has nothing
 * to be stiff with. Waving it WAVE.amp either way gives it depth over its whole height,
 * for ~5% more plastic (beam arithmetic, not a print: ~40x a flat 0.6 mm sheet).
 *
 * It bends a FINISHED wall rather than sweeping a new one, so a wavy wall is the flat
 * wall's own mesh: same place, same contact, same tines. The bend is a map of (s along
 * the line, o across it, z): the centreline moves off(s) x fade(z) sideways and the
 * section turns square to it, so the wall keeps its thickness (a plain sideways shift
 * would thin a one-line fin where the wave is steep).
 *  - fade is 0 from the contact down past the tip taper, then ramps over WAVE.fadeH: the
 *    contact line, gap and tines do not move at all. ~20deg off upright, never an overhang.
 *  - a wall with a station standing on the part fades out at its bottom too: its foot
 *    follows that floor to 0.2 mm, so it stays where it was measured.
 *  - off is 0 at both ends (over WAVE.endH), so an end keeps the clearance it had.
 *  - the phase comes from the plate, not the wall, so parallel fins wave in step along
 *    their middles. Where one ends beside another they don't: the caller measures that.
 * The mesh is cut at the stations and the fade's edges first, each shared edge the same
 * way from both sides, so a closed solid stays closed, cutouts included.
 *
 * Left flat: a wall that already curves (an arc is stiff the same way), one shorter than
 * WAVE.minLen (under a wave long: ribs' job) or lower than WAVE.minH (it doesn't sway),
 * and one with ribs already in its mesh. The caller refuses a bend that isn't clear.
 */
import { solidClearance } from '../inside.js';
import { PROP } from './config.js';

export const WAVE = {
  amps: [1.5, 1.0, 0.6], // mm either side of the line: the first that clears is built, else flat
  length: 20,        // mm per wave: 1.5 mm turns no tighter than ~3.5 mm (where it comes in at an end), wider than the 3 mm foot
  endH: 8,           // mm at each end over which the wave comes in
  fadeH: 4,          // mm of height over which it fades to straight
  tipClear: 0.5,     // mm kept straight under the tip taper
  footClear: 2.0,    // mm kept straight over a floor on the part
  minLen: 20,        // mm: a shorter wall stays flat
  minH: 15,          // mm: a lower wall stays flat
  straight: 0.05,    // mm a line may stray from its chord and still be straight
};
const EPS = 1e-6;
const smooth = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const clamp01 = (t) => Math.max(0, Math.min(1, t));

/** The straight line's frame, or null when this wall isn't one to wave. `line`: its
 *  contact stations; `floors`: the z each one stands on (0 the plate). */
export function waveFrame(line, floors) {
  const n = line?.length ?? 0;
  if (n < 3) return null;
  let a = line[0], b = line[n - 1];
  // one heading for a line whichever end it was laid from, so neighbours wave in step
  const flip = b[0] - a[0] < -EPS || (Math.abs(b[0] - a[0]) <= EPS && b[1] < a[1]);
  const at = line.map((p, i) => ({ p, floor: floors[i] }));
  if (flip) { at.reverse(); [a, b] = [b, a]; }
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (len < WAVE.minLen) return null;
  const dx = (b[0] - a[0]) / len, dy = (b[1] - a[1]) / len;
  const st = [];
  let height = 0;
  for (const { p, floor } of at) {
    const x = p[0] - a[0], y = p[1] - a[1], s = x * dx + y * dy;
    if (Math.abs(x * dy - y * dx) > WAVE.straight) return null;
    if (st.length && s <= st.at(-1).s + EPS) return null;    // doubles back
    st.push({ s, top: p[2], floor });
    height = Math.max(height, p[2] - floor);
  }
  if (height < WAVE.minH) return null;
  return { a, dx, dy, len, st, onPart: st.some((q) => q.floor > PROP.gap + 0.5),
           phase: a[0] * dx + a[1] * dy };
}

/** Read each station's bottom off the mesh: the wall's floor is the highest surface
 *  under its whole width, not the one under its centre, and on a slope or a step the
 *  two differ by more than the clearance under it. */
export function seatFrame(f, verts) {
  const low = f.st.map(() => Infinity);
  for (const p of verts) {
    const s = (p[0] - f.a[0]) * f.dx + (p[1] - f.a[1]) * f.dy;
    let lo = 0, hi = f.st.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (f.st[m].s <= s) lo = m; else hi = m; }
    const k = s - f.st[lo].s < f.st[hi].s - s ? lo : hi;
    if (Math.abs(f.st[k].s - s) < 0.02 && p[2] < low[k]) low[k] = p[2];
  }
  f.st.forEach((q, k) => { if (low[k] < q.top) q.floor = low[k]; });
}

/** Sideways offset of the full wave at s, and its slope. */
function offsetAt(f, s, amp) {
  if (s <= 0 || s >= f.len) return [0, 0];
  const near = Math.min(s, f.len - s), t = near / WAVE.endH;
  const env = smooth(t), dEnv = t < 1 ? 6 * t * (1 - t) / WAVE.endH * (s < f.len - s ? 1 : -1) : 0;
  const w = 2 * Math.PI / WAVE.length, ph = w * (f.phase + s);
  return [amp * env * Math.sin(ph), amp * (dEnv * Math.sin(ph) + env * w * Math.cos(ph))];
}

/** Top and floor of the wall at s, between its stations. */
function levelsAt(f, s) {
  const { st } = f;
  let lo = 0, hi = st.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (st[m].s <= s) lo = m; else hi = m; }
  const p = st[lo], q = st[hi], t = clamp01((s - p.s) / (q.s - p.s));
  return [p.top + (q.top - p.top) * t, p.floor + (q.floor - p.floor) * t];
}

const fadeTop = () => PROP.tipH + WAVE.tipClear;
function fadeAt(f, s, z) {
  const [top, floor] = levelsAt(f, s);
  const down = clamp01((top - z - fadeTop()) / WAVE.fadeH);
  return f.onPart ? Math.min(down, clamp01((z - floor - WAVE.footClear) / WAVE.fadeH)) : down;
}

/** Split triangles where g crosses 0. A shared edge is cut at one point: the
 *  interpolation always runs from its lexicographically lower end. */
function cutAt(tris, g) {
  const out = [], before = (p, q) => p[0] - q[0] || p[1] - q[1] || p[2] - q[2];
  const mid = (p, q, gp, gq) => {
    if (before(p, q) > 0) { [p, q] = [q, p]; [gp, gq] = [gq, gp]; }
    const t = gp / (gp - gq);
    return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t, ...p.slice(3)];
  };
  for (const tri of tris) {
    const v = tri.map(g).map((d) => (Math.abs(d) < EPS ? 0 : d));
    if (!(Math.min(...v) < 0 && Math.max(...v) > 0)) { out.push(tri); continue; }
    const neg = [], pos = [];
    for (let i = 0; i < 3; i++) {
      const j = (i + 1) % 3;
      if (v[i] <= 0) neg.push(tri[i]);
      if (v[i] >= 0) pos.push(tri[i]);
      if (v[i] * v[j] < 0) { const m = mid(tri[i], tri[j], v[i], v[j]); neg.push(m); pos.push(m); }
    }
    for (const poly of [neg, pos]) for (let i = 1; i + 1 < poly.length; i++) out.push([poly[0], poly[i], poly[i + 1]]);
  }
  return out;
}

/**
 * Bend `verts` (a wall's triangle soup, tines and foot included) by `amp`. Returns
 * `{ tris, moved, was, shift }`: the whole bent soup, only the triangles that moved (what
 * needs measuring), those same ones flat, and shift(x, y) -- how far the full wave carries the centreline
 * there, for a rib to stand on. Null when something in the mesh reaches out past the
 * foot (ribs): bent, it would fold.
 */
export function bendWall(verts, f, amp) {
  const sOf = (p) => (p[0] - f.a[0]) * f.dx + (p[1] - f.a[1]) * f.dy;
  const oOf = (p) => (p[1] - f.a[1]) * f.dx - (p[0] - f.a[0]) * f.dy;
  const reach = Math.max(PROP.footMax, PROP.squatBrimW) + 0.5;
  for (const p of verts) if (Math.abs(oOf(p)) > reach && fadeAt(f, sOf(p), p[2]) > 0) return null;
  // cut each triangle at the stations it spans: the wave, the top and the floor are read
  // between stations, so within one everything below is a straight cut
  let tris = [];
  for (let i = 0; i + 2 < verts.length; i += 3) {
    let part = [[verts[i], verts[i + 1], verts[i + 2]]];
    const s = part[0].map(sOf), lo = Math.min(...s), hi = Math.max(...s);
    for (const q of f.st) if (q.s > lo + EPS && q.s < hi - EPS) part = cutAt(part, (p) => sOf(p) - q.s);
    for (const t of part) tris.push(t);
  }
  const t0 = fadeTop(), cuts = [t0, t0 + WAVE.fadeH].map((d) => (p) => levelsAt(f, sOf(p))[0] - p[2] - d);
  if (f.onPart) for (const d of [WAVE.footClear, WAVE.footClear + WAVE.fadeH]) cuts.push((p) => p[2] - levelsAt(f, sOf(p))[1] - d);
  for (const g of cuts) tris = cutAt(tris, g);

  const done = new Map();   // one bent vertex per vertex, so records shared by a solid stay shared
  const bend = (p) => {
    let q = done.get(p);
    if (q) return q;
    const s = sOf(p), k = fadeAt(f, s, p[2]), [w, dw] = offsetAt(f, s, amp);
    if (k === 0 || (w === 0 && dw === 0)) q = p;
    else {
      const o = oOf(p), m = Math.hypot(1, k * dw);
      const ds = -o * k * dw / m, across = k * w + o / m - o;
      q = [p[0] + f.dx * ds - f.dy * across, p[1] + f.dy * ds + f.dx * across, ...p.slice(2)];
    }
    done.set(p, q);
    return q;
  };
  const out = [], moved = [], was = [];
  for (const t of tris) {
    const b = t.map(bend);
    for (const p of b) out.push(p);
    if (b.some((p, i) => p !== t[i])) { for (const p of b) moved.push(p); for (const p of t) was.push(p); }
  }
  return { tris: out, moved, was, shift: (x, y) => {
    const [w] = offsetAt(f, sOf([x, y]), amp);
    return [-f.dy * w, f.dx * w];
  } };
}

/** Does the bend bring the body within sideClear of the part anywhere it wasn't already?
 *  Judged triangle by triangle against the flat one: under a steep ceiling the flat
 *  wall's own shoulder sits closer than sideClear, and the bend starts below it. */
function nearer(part, { moved, was }) {
  const gapOf = (vs) => solidClearance(part.topo, part.rot, part.offset, vs, PROP.sideClear, true)?.d ?? PROP.sideClear;
  // most of a wall is clear: measure it in runs, and one by one only in a run that isn't
  const RUN = 96;
  for (let r = 0; r < moved.length; r += RUN) {
    if (gapOf(moved.slice(r, r + RUN)) >= PROP.sideClear) continue;
    for (let i = r; i < Math.min(r + RUN, moved.length); i += 3) {
      const d = gapOf(moved.slice(i, i + 3));
      if (d < PROP.sideClear && d < gapOf(was.slice(i, i + 3)) - 0.01) return true;
    }
  }
  return false;
}

/**
 * The wave this wall can carry, or null to leave it flat: the first of WAVE.amps whose
 * bent body comes no nearer the part than sideClear (`part`: { topo, rot, offset }; without it, as
 * in Draw's live preview, the part isn't measured) and passes `clear(moved)`.
 */
export function waveWall(verts, line, floors, part = null, clear = () => true) {
  const f = waveFrame(line, floors);
  if (!f) return null;
  seatFrame(f, verts);
  for (const amp of WAVE.amps) {
    const b = bendWall(verts, f, amp);
    if (!b || !b.moved.length) return null;
    if (part && nearer(part, b)) continue;
    if (clear(b.moved)) return { ...b, amp };
  }
  return null;
}
