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
const BESIDE = 0.12;      // mm the body's top may stand out past its crest (an arc wall with cutouts)
const LEVEL = 0.005;      // mm its height may differ from the crest's bottom there
const xy = (p) => `${p[0].toFixed(6)},${p[1].toFixed(6)}`;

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

/** The barycentrics of the point of triangle p q r nearest (x, y) in plan; `here` its own. */
function nearest(x, y, p, q, r, here) {
  if (here.every((v) => v >= 0)) return here;
  let best = null, far = Infinity;
  for (const [a, b, i, j] of [[p, q, 0, 1], [q, r, 1, 2], [r, p, 2, 0]]) {
    const dx = b.x - a.x, dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1)));
    const d = Math.hypot(a.x + t * dx - x, a.y + t * dy - y);
    if (d < far) { far = d; best = [0, 0, 0]; best[i] = 1 - t; best[j] = t; }
  }
  return best;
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
  for (let i = 0; i < at.length; i += 3) {
    if (!isTop(i)) continue;
    const [a, B, b] = [at[i], at[i + 1], at[i + 2]], A = at[i + 4];
    if (!isTop(i + 3) || at[i + 3] !== a || at[i + 5] !== B) continue;
    a.mate = b; b.mate = a; A.mate = B; B.mate = A;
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

  // The body rises with the crest's bottom face over it: every corner of its top face, not
  // only those at a section -- a cutout or a wave splits that face anywhere in it, and on
  // an arc it stands a little wider than the crest.
  const grid = new Map(), cell = (v) => Math.floor(v / 2);
  for (let i = 0; i < at.length; i += 3) {
    const f = [at[i], at[i + 1], at[i + 2]], [p, q, r] = f;
    const area = (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
    if (Math.abs(area) < 1e-9 || !f.every((c, k) => crest[i + k][2] === c.bot)) continue;
    const span = (k) => [cell(Math.min(p[k], q[k], r[k]) - BESIDE), cell(Math.max(p[k], q[k], r[k]) + BESIDE)];
    const [x0, x1] = span('x'), [y0, y1] = span('y');
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
      const k = `${x},${y}`;
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push({ f, area });
    }
  }
  /** How far the crest over body corner `v` rises there; null when `v` isn't under one.
   *  Where two walls cross, the higher: neither crest is left standing on air. */
  const riseOver = ([x, y, z]) => {
    let best = null;
    for (const { f: [p, q, r], area } of grid.get(`${cell(x)},${cell(y)}`) ?? []) {
      const v = ((x - p.x) * (r.y - p.y) - (y - p.y) * (r.x - p.x)) / area;
      const w = ((q.x - p.x) * (y - p.y) - (q.y - p.y) * (x - p.x)) / area;
      const at = ([u, v, w], k) => u * p[k] + v * q[k] + w * r[k];
      const here = [1 - v - w, v, w], near = nearest(x, y, p, q, r, here);
      if (Math.hypot(at(near, 'x') - x, at(near, 'y') - y) > BESIDE) continue;
      if (Math.abs(at(here, 'bot') + CREST_OVERLAP - z) > LEVEL) continue;
      best = Math.max(best ?? 0, at(near, 'lift'));
    }
    return best;
  };
  // Its top faces are the triangles with all three corners there (a tine's reach out)
  const top = new Map(), key = (p) => `${xy(p)},${p[2].toFixed(6)}`;
  for (let i = 0; i < tris.length; i += 3) {
    if (isCrest(tris[i])) continue;
    const up = [];
    for (let k = 0; k < 3; k++) { const l = riseOver(tris[i + k]); if (l === null) break; up.push(l); }
    if (up.length === 3) up.forEach((l, k) => top.set(key(tris[i + k]), l));
  }
  const moved = new Map();                                      // a shared vertex stays shared
  const raise = (p, lift) => {
    if (!(lift > 0)) return p;
    if (!moved.has(p)) { const q = p.slice(); q[2] += lift; moved.set(p, q); }
    return moved.get(p);
  };
  let n = 0;
  return tris.map((p) => (isCrest(p) ? raise(p, at[n++].lift)
    : raise(p, top.get(key(p)) ?? 0)));
}
