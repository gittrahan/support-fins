/**
 * Faces buried in another solid of the same part (local issue 086): a body sunk into a
 * plate, a peg into its hole. A slicer fuses the two, so such an underside is no
 * overhang, and the piece it belongs to doesn't start in mid-air.
 *
 * Read just in front of a face: material there, belonging to a solid other than the
 * face's own, means the face is covered at that point. A solid is a closed shell wound
 * outward (shells.js); open meshes take no part, and nothing is claimed of a face within
 * the bounds of one, which may be a cavity with a hole in its wall. A face counts as buried only when
 * EVERY point read on it is covered, so one that is partly in the open stays an
 * overhang, whole.
 */
import { closedShells } from './shells.js';
import { heldByShells } from './inside.js';

const FRONT = 0.02;       // mm in front of the face: past the weld's rounding, short of any print gap
const INSET = 0.05;       // mm in from the face's edges, where a ray would run along the other solid's skin
const PITCH = 1.0;        // mm between the points read on a face: a slot narrower than this is a bridge
const MOST = 100000;      // points on one face at most; a bigger one stays an overhang, unread
const NOT = 1, BURIED = 2;

/** Per part: which faces have been read, and which solids' boxes meet. Not enumerable,
 *  so a copy of the topology sent to a Worker leaves it behind. */
function cacheOf(topo) {
  if (!topo._buried) {
    const shells = topo.adjA ? closedShells(topo) : null;
    const some = shells && shells.outward.filter(Boolean).length > 1;
    Object.defineProperty(topo, '_buried', { enumerable: false, configurable: true,
      value: { shells: some ? shells : null, state: some ? new Uint8Array(topo.nFaces) : null, meets: new Map(), open: new Map() } });
  }
  return topo._buried;
}

const boxesMeet = (A, B) => [0, 2, 4].every((i) => A[i] <= B[i + 1] + FRONT && B[i] <= A[i + 1] + FRONT);

/** Is face `f` within reach of an open mesh's bounds? */
function byOpen(topo, f) {
  const c = cacheOf(topo), s = c.shells.of[f], { pos } = topo, o = f * 9;
  let list = c.open.get(s);
  if (!list) c.open.set(s, (list = c.shells.openBox.filter((b) => s < 0 || boxesMeet(b, c.shells.box[s]))));
  if (!list.length) return false;
  const own = [0, 1, 2].flatMap((i) => [Math.min(pos[o + i], pos[o + 3 + i], pos[o + 6 + i]),
    Math.max(pos[o + i], pos[o + 3 + i], pos[o + 6 + i])]);
  return list.some((b) => boxesMeet(b, own));
}

/** The outward solids whose boxes meet shell `s`'s. */
function neighbours(c, s) {
  let list = c.meets.get(s);
  if (list) return list;
  const A = c.shells.box[s];
  list = [];
  for (let k = 0; k < c.shells.box.length; k++) {
    const B = c.shells.box[k];
    if (k !== s && c.shells.outward[k] && boxesMeet(A, B)) list.push(k);
  }
  c.meets.set(s, list);
  return list;
}

/** Calls `each(x, y, z)` with points just in front of face `f`, its corners first,
 *  until it returns true; null, unread, for a face too big or by an open mesh. */
function inFront(topo, f, each) {
  const { pos, nrm, area } = topo, o = f * 9, n = f * 3;
  const A = [pos[o], pos[o + 1], pos[o + 2]], B = [pos[o + 3], pos[o + 4], pos[o + 5]], C = [pos[o + 6], pos[o + 7], pos[o + 8]];
  const len = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
  const ab = len(A, B), bc = len(B, C), ca = len(C, A), longest = Math.max(ab, bc, ca);
  if (!(area[f] > 0)) return false;
  if (byOpen(topo, f)) return null;
  // toward the incentre: every edge moves in by the same INSET (half way at most)
  const round = ab + bc + ca, k = Math.min(0.5, INSET / (2 * area[f] / round));
  const mid = [0, 1, 2].map((i) => (bc * A[i] + ca * B[i] + ab * C[i]) / round);
  const [a, b, c] = [A, B, C].map((p) => p.map((v, i) => v + (mid[i] - v) * k + nrm[n + i] * FRONT));
  const at = (u, v) => {
    const w = 1 - u - v;
    return each(w * a[0] + u * b[0] + v * c[0], w * a[1] + u * b[1] + v * c[1], w * a[2] + u * b[2] + v * c[2]);
  };
  if (at(0, 0) || at(1, 0) || at(0, 1) || at(1 / 3, 1 / 3)) return true;
  // a lattice along the two shorter edges, so a long sliver isn't read a thousandfold
  // across, and the points where its rows meet the third edge
  const turn = longest === bc ? [0, 1, 2] : longest === ca ? [1, 2, 0] : [2, 0, 1];
  const [p, q, w] = turn.map((i) => [a, b, c][i]);
  const nu = Math.max(1, Math.ceil(len(p, q) / PITCH)), nv = Math.max(1, Math.ceil(len(p, w) / PITCH));
  if (nu * nv / 2 > MOST) return null;
  const on = (u, v) => each(...[0, 1, 2].map((i) => p[i] + u * (q[i] - p[i]) + v * (w[i] - p[i])));
  for (let i = 0; i <= nu; i++) {
    const u = i / nu;
    for (let k = 0; k / nv < 1 - u; k++) if (on(u, k / nv)) return true;
    if (on(u, 1 - u)) return true;
  }
  for (let k = 1; k < nv; k++) if (on(1 - k / nv, k / nv)) return true;
  return false;
}

/** Is the point in material, and in one of `solids`? */
function covered(topo, solids, x, y, z) {
  const { box } = cacheOf(topo).shells;
  const inBox = (s) => { const b = box[s]; return x >= b[0] && x <= b[1] && y >= b[2] && y <= b[3] && z >= b[4] && z <= b[5]; };
  return solids.some(inBox) && heldByShells(topo, solids, x, y, z);
}

/** Is face `f` wholly buried in the part's other solids? Worked out once a face. */
export function isBuried(topo, f) {
  const c = cacheOf(topo);
  if (!c.shells) return false;
  if (!c.state[f]) {
    const s = c.shells.of[f];
    const others = s < 0 ? [] : neighbours(c, s);
    c.state[f] = others.length && topo.area[f] > 0
      && inFront(topo, f, (x, y, z) => !covered(topo, others, x, y, z)) === false ? BURIED : NOT;
  }
  return c.state[f] === BURIED;
}

/**
 * Does another solid hold a low point of the part (islands.js) from below? `star` are the
 * faces round it, `isLow(vertex)` which of their corners are the low ones, `down` the way
 * to the plate in the mesh's own frame. All of it must be held: each level face wholly
 * buried, each level edge along its length, a lone tip at the tip.
 */
export function heldBySolid(topo, star, isLow, down) {
  const c = cacheOf(topo);
  if (!c.shells) return false;
  const faces = [...star], own = c.shells.of[faces[0]];
  const others = own < 0 ? [] : neighbours(c, own);
  if (!others.length || faces.some((f) => byOpen(topo, f))) return false;
  const { pos, vid } = topo, flat = new Set(), edges = new Map(), tips = new Map();
  const key = (a, b) => (a < b ? `${a},${b}` : `${b},${a}`);
  for (const f of faces) {
    const low = [0, 1, 2].filter((i) => isLow(vid[f * 3 + i]));
    const at = low.map((i) => f * 9 + i * 3), v = low.map((i) => vid[f * 3 + i]);
    if (low.length === 3) {
      if (!isBuried(topo, f)) return false;
      for (const [i, j] of [[0, 1], [1, 2], [2, 0]]) flat.add(key(v[i], v[j]));
      for (const u of v) flat.add(u);
    } else if (low.length === 2) edges.set(key(v[0], v[1]), [at[0], at[1], v]);
    else if (low.length === 1) tips.set(v[0], [at[0], at[0], v]);
  }
  for (const [, , v] of edges.values()) for (const u of v) tips.delete(u);
  for (const [k, [p, q]] of [...edges, ...tips]) {
    if (flat.has(k)) continue;                       // the border of a face already read
    const d = [0, 1, 2].map((i) => pos[q + i] - pos[p + i]);
    const n = p === q ? 0 : Math.max(1, Math.ceil(Math.hypot(...d) / PITCH));
    for (let i = 0; i <= n; i++) {
      const [x, y, z] = [0, 1, 2].map((m) => pos[p + m] + (n ? d[m] * i / n : 0) + down[m] * FRONT);
      if (!covered(topo, others, x, y, z)) return false;
    }
  }
  return true;
}

/** Do the solids that faces `f` and `g` belong to run into each other, or touch face
 *  to face? */
export function solidsMeet(topo, f, g) {
  const c = cacheOf(topo);
  if (!c.shells) return false;
  const a = c.shells.of[f], b = c.shells.of[g];
  if (a < 0 || b < 0 || a === b || !c.shells.outward[a] || !neighbours(c, a).includes(b)) return false;
  const { pos } = topo;
  const reaches = (from, to) => {
    const B = c.shells.box[to], only = [to];
    return c.shells.faces[from].some((q) => {
      const o = q * 9;
      for (let i = 0; i < 3; i++) {
        if (Math.min(pos[o + i], pos[o + 3 + i], pos[o + 6 + i]) > B[2 * i + 1] + FRONT
          || Math.max(pos[o + i], pos[o + 3 + i], pos[o + 6 + i]) < B[2 * i] - FRONT) return false;
      }
      return inFront(topo, q, (x, y, z) => covered(topo, only, x, y, z)) === true;
    });
  };
  return reaches(a, b) || reaches(b, a);
}
