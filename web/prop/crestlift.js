/**
 * CREST LIFT -- Interface gap 0 (`PROP.ifaceGap`, GitHub #428): raise the interface
 * over flat contacts until it touches the part.
 *
 * A material that won't bond to the part needs no gap under it. But the gap is what
 * every placement decision measures (weld checks, the races between rows, what a wall
 * stands clear of), so nothing is BUILT at 0: the whole build runs at the support gap,
 * and this moves the finished crests (prop/crest.js) as the very last step. Which
 * walls exist can't depend on it.
 *
 * A crest and the top of the body under it rise together, so the interface stays one
 * layer and the body stays that layer off the part. Each section rises by the least
 * room found anywhere over the crest's top faces beside it, sampled against the part
 * across their full width: under a tilted, curved or stepped underside the nearest
 * point touches and nothing enters. A crest beside a step may stay at the support gap.
 *
 * Only Flat contacts (`iface: 'flat'`) has the setting, so every tagged solid here is
 * a crest, but for tines recorded for a filament of their own (support-roles.js).
 */
import { PROP } from './config.js';
import { CREST_OVERLAP } from './crest.js';
import { surfaceZsAt } from './surface.js';

const SAMPLE = 0.1;       // mm between room samples: a ridge between two is missed by under 0.01
const MOST = 1.5;         // a crest rises at most this many gaps: a wall top that sits
                          // lower than that was settled there for something else
const xy = (p) => `${p[0].toFixed(6)},${p[1].toFixed(6)}`;
const same = (a, b) => Math.abs(a - b) < 1e-5;

/** Is there a gap of its own to give the flat contacts? */
export const liftsCrests = () => PROP.iface === 'flat' && Number.isFinite(PROP.ifaceGap)
  && PROP.ifaceGap < PROP.gap && PROP.tineDir !== 'vertical';

/** The crests' corners, one per crest and XY: { x, y, top, bot, lift }, by solid. */
function columnsOf(crest) {
  const id = new Map(), up = [];
  const root = (i) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
  const vert = crest.map((p) => {
    const k = `${xy(p)},${p[2].toFixed(6)}`;
    if (!id.has(k)) { id.set(k, up.length); up.push(up.length); }
    return id.get(k);
  });
  for (let i = 0; i < vert.length; i += 3) for (const j of [1, 2]) up[root(vert[i + j])] = root(vert[i]);
  const cols = new Map();
  const at = crest.map((p, i) => {
    const k = `${root(vert[i])}|${xy(p)}`;
    let c = cols.get(k);
    if (!c) cols.set(k, c = { solid: root(vert[i]), x: p[0], y: p[1], top: p[2], bot: p[2], lift: Infinity });
    c.top = Math.max(c.top, p[2]); c.bot = Math.min(c.bot, p[2]);
    return c;
  });
  return { at, cols: [...cols.values()] };
}

/** The least room over top face A B C: from it up to the part. */
function roomOver(A, B, C, part) {
  const d = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
  const n = Math.max(1, Math.ceil(Math.max(d(A, B), d(B, C), d(C, A)) / SAMPLE));
  const bot = Math.min(A.bot, B.bot, C.bot);
  let room = Infinity;
  for (let i = 0; i <= n; i++) for (let j = 0; i + j <= n; j++) {
    const a = i / n, b = j / n, c = 1 - a - b, top = a * A.top + b * B.top + c * C.top;
    for (const z of surfaceZsAt(part, a * A.x + b * B.x + c * C.x, a * A.y + b * B.y + c * C.y)) {
      if (z > bot) room = Math.min(room, z - top);
    }
  }
  return room;
}

/**
 * `tris` (vertex triples in print space, crests tagged v[3] === 1) with every flat
 * contact's crest and the body top under it raised to PROP.ifaceGap below `part` (the
 * seated part, flat). The same triangles in the same order, so every range kept over
 * them holds; the very same array when there is nothing to raise.
 */
export function liftCrests(tris, part) {
  if (!liftsCrests()) return tris;
  const isCrest = (p) => p[3] === 1 && p[4]?.role !== 'tine';
  const crest = tris.filter(isCrest), { at, cols } = columnsOf(crest);
  if (!cols.length) return tris;
  // A top face between two sections is two triangles, [a, B, b] then [a, A, B] (solids.js
  // ribbon: a b one section's corners, A B the next's), which says whose corners pair up.
  const isTop = (i) => i + 2 < at.length && [0, 1, 2].every((k) => crest[i + k][2] === at[i + k].top);
  const edges = [];                                             // the crest's long edges
  for (let i = 0; i < at.length; i += 3) {
    if (!isTop(i)) continue;
    const [a, B, b] = [at[i], at[i + 1], at[i + 2]], A = at[i + 4];
    if (!isTop(i + 3) || at[i + 3] !== a || at[i + 5] !== B) continue;
    a.mate = b; b.mate = a; A.mate = B; B.mate = A;
    edges.push([a, A], [b, B]);
    const room = Math.min(roomOver(a, B, b, part), roomOver(a, A, B, part));
    for (const c of [a, b, A, B]) c.lift = Math.min(c.lift, room);
    i += 3;
  }
  // Both corners of a section rise alike. Apart, they'd twist the face between two
  // sections, and the crest and the body split a twisted face along opposite diagonals:
  // a slit between them on one half.
  const rise = cols.map((c) => {
    const room = Math.min(c.lift, c.mate?.lift ?? 0) - PROP.ifaceGap;
    return Number.isFinite(room) ? Math.max(0, Math.min(MOST * PROP.gap, room)) : 0;
  });
  cols.forEach((c, i) => { c.lift = rise[i]; });

  // The body's top corners lie along those edges: at the sections, and between them where
  // a cutout has split the wall (cutout.js)
  const grid = new Map(), cell = (v) => Math.floor(v / 2);
  for (const e of edges) {
    const [p, q] = e, x1 = cell(Math.max(p.x, q.x) + 1e-5), y1 = cell(Math.max(p.y, q.y) + 1e-5);
    for (let x = cell(Math.min(p.x, q.x) - 1e-5); x <= x1; x++) for (let y = cell(Math.min(p.y, q.y) - 1e-5); y <= y1; y++) {
      const k = `${x},${y}`;
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(e);
    }
  }
  const under = ([x, y, z]) => {
    for (const [p, q] of grid.get(`${cell(x)},${cell(y)}`) ?? []) {
      const dx = q.x - p.x, dy = q.y - p.y;
      const t = Math.max(0, Math.min(1, ((x - p.x) * dx + (y - p.y) * dy) / (dx * dx + dy * dy || 1)));
      const on = (k) => p[k] + t * (q[k] - p[k]);
      if (same(x, on('x')) && same(y, on('y')) && same(z, on('bot') + CREST_OVERLAP)) return on('lift');
    }
    return 0;
  };
  const moved = new Map();                                      // a shared vertex stays shared
  const raise = (p, lift) => {
    if (!(lift > 0)) return p;
    if (!moved.has(p)) { const q = p.slice(); q[2] += lift; moved.set(p, q); }
    return moved.get(p);
  };
  let n = 0;
  return tris.map((p) => (isCrest(p) ? raise(p, at[n++].lift)
    : raise(p, under(p))));
}
