/**
 * Solids that overlap (local issue 086): what inside.js's whole-mesh parity gets wrong.
 *
 * A part can be several closed shells pushed into each other (a cut project's body,
 * the plate it is sunk into, its pegs). A point inside two of them crosses an even
 * number of faces and read as OUTSIDE, so fins were built buried in solid material.
 *
 * The rule only ever ADDS "inside" to parity's answer: a point is also inside when
 * two or more separate solids each hold it. A solid here is an outward-wound shell
 * (positive volume). An inward-wound one is a void, however it sits -- poking through
 * the skin, or across a seam -- and reading it as a solid would call open air inside
 * and drop supports that are needed; missing an overlap with an inside-out solid only
 * leaves the old buried fin. A shell lying wholly within another is not separate --
 * usually a cavity -- so the two count together, as before. Open and non-manifold
 * shells have no parity of their own and take no part. One shell, or shells that
 * never overlap: parity's answer. Known limit: where four hollow parts all overlap,
 * a cavity can cancel the wrong part.
 */

// a vertex this close to the other shell's surface is on it, not outside (a void
// that reaches the skin is still a void)
const ON_MM = 0.01;
// vertices read to tell "wholly within". Missing the one that pokes out calls the
// shell nested, which is the old answer.
const SAMPLES = 64;

/**
 * The mesh's closed shells, or null when there are fewer than two (nothing can
 * overlap). Closed = every face of it meets three others, one an edge. `openBox`: the
 * bounds of each shell that isn't.
 */
export function closedShells(topo) {
  const { pos, nFaces, adjA, adjB } = topo;
  if (!adjA) return null;
  const parent = new Int32Array(nFaces), degree = new Int32Array(nFaces);
  for (let f = 0; f < nFaces; f++) parent[f] = f;
  const find = (x) => {
    while (parent[x] !== x) x = parent[x] = parent[parent[x]];
    return x;
  };
  for (let e = 0; e < adjA.length; e++) {
    degree[adjA[e]]++; degree[adjB[e]]++;
    const a = find(adjA[e]), b = find(adjB[e]);
    if (a !== b) parent[a] = b;
  }
  const open = new Uint8Array(nFaces);
  for (let f = 0; f < nFaces; f++) if (degree[f] !== 3) open[find(f)] = 1;

  // one closed shell or none: nothing to overlap, and nothing more to build
  let closed = 0;
  for (let f = 0; f < nFaces; f++) if (find(f) === f && !open[f]) closed++;
  if (closed < 2) return null;

  const of = new Int32Array(nFaces).fill(-1), id = new Int32Array(nFaces).fill(-1);
  const faces = [], openFaces = new Map();
  for (let f = 0; f < nFaces; f++) {
    const r = find(f);
    if (open[r]) {
      if (!openFaces.has(r)) openFaces.set(r, []);
      openFaces.get(r).push(f);
      continue;
    }
    if (id[r] < 0) { id[r] = faces.length; faces.push([]); }
    of[f] = id[r];
    faces[id[r]].push(f);
  }
  const bounds = (list) => {
    const b = [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity];
    for (const f of list) {
      for (let p = f * 9; p < f * 9 + 9; p++) {
        const k = 2 * (p % 3);
        if (pos[p] < b[k]) b[k] = pos[p];
        if (pos[p] > b[k + 1]) b[k + 1] = pos[p];
      }
    }
    return b;
  };
  const box = faces.map(bounds), openBox = [...openFaces.values()].map(bounds);
  // which way each shell is wound; about its own first vertex, so a part far from
  // the origin doesn't lose the sign to rounding
  const outward = faces.map((list) => {
    const ox = pos[list[0] * 9], oy = pos[list[0] * 9 + 1], oz = pos[list[0] * 9 + 2];
    let v = 0;
    for (const f of list) {
      const o = f * 9;
      const ax = pos[o] - ox, ay = pos[o + 1] - oy, az = pos[o + 2] - oz;
      const bx = pos[o + 3] - ox, by = pos[o + 4] - oy, bz = pos[o + 5] - oz;
      const cx = pos[o + 6] - ox, cy = pos[o + 7] - oy, cz = pos[o + 8] - oz;
      v += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
    }
    return v > 0;
  });
  return { of, faces, box, openBox, outward, within: new Map() };
}

/**
 * Do two or more separate solids hold the point? `hits` are the faces its ray
 * crossed. `holds(shell, x, y, z)` is that shell's own parity at a point, and
 * `near(shell, x, y, z, mm)` whether its surface is that close (both inside.js's).
 */
export function inTwoSolids(pos, shells, hits, holds, near) {
  const odd = new Set();
  for (const f of hits) {
    const s = shells.of[f];
    if (s >= 0 && !odd.delete(s)) odd.add(s);
  }
  if (odd.size < 2) return false;

  const around = [...odd];
  const within = (a, b) => a !== b && isWithin(pos, shells, a, b, holds, near);
  const roots = [], inner = [];
  for (const s of around) {
    (around.some((other) => within(s, other)) ? inner : roots).push(s);
  }
  const parts = roots.filter((r) => shells.outward[r]);
  if (parts.length < 2) return false;

  // Each shell inside a root cancels ONE root that holds it, as a cavity cancels its
  // own part: where two hollow parts overlap, each void may lie within both skins.
  // The ones with the fewest choices first.
  const count = new Map(parts.map((r) => [r, 1]));
  const choices = inner.map((s) => parts.filter((r) => within(s, r))).sort((x, y) => x.length - y.length);
  for (const held of choices) {
    if (!held.length) continue;
    const r = held.find((h) => count.get(h) & 1) ?? held[0];
    count.set(r, count.get(r) + 1);
  }
  let solids = 0;
  for (const n of count.values()) solids += n & 1;
  return solids >= 2;
}

/** Is shell `a` wholly within (or on) shell `b`? Worked out once a pair. */
function isWithin(pos, shells, a, b, holds, near) {
  const key = a * shells.faces.length + b;
  let v = shells.within.get(key);
  if (v !== undefined) return v;
  const A = shells.box[a], B = shells.box[b];
  v = [0, 2, 4].every((k) => A[k] >= B[k] - ON_MM && A[k + 1] <= B[k + 1] + ON_MM);
  const list = shells.faces[a];
  const step = Math.max(1, Math.floor(list.length * 3 / SAMPLES));
  for (let i = 0; v && i < list.length * 3; i += step) {
    const p = list[(i / 3) | 0] * 9 + (i % 3) * 3;
    const x = pos[p], y = pos[p + 1], z = pos[p + 2];
    if (!holds(b, x, y, z) && !near(b, x, y, z, ON_MM)) v = false;
  }
  shells.within.set(key, v);
  return v;
}
