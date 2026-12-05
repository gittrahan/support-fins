/** Optional, synchronous emission capture. Nothing is attached to output vertices.
 * Identity is carried only through engine copy hooks, never inferred from XYZ or
 * material records. Snapshots are taken at the END of the real build, after its
 * legitimate orientation/placement helpers, not at primitive emission time.
 */
let active = null;
const issued = new WeakMap();
const sections = value => [value?.triangles, value?.padTriangles ?? []];
const validSections = arrays => arrays.every(a => Array.isArray(a) && a.length % 3 === 0 &&
  a.every(p => p && p.length >= 3 && [p[0], p[1], p[2]].every(Number.isFinite)));
const snapshot = t => t.map(p => p.slice(0, 3));
const same = (t, s) => t.every((p, i) => s[i].every((v, k) => p[k] === v));

// Only explicit engine transforms inherit identity, and only during generation.
// Calling a placement helper AFTER capture cannot renew an issued snapshot.
export function copyRoofSupportVertex(from, to) {
  if (active && active.ids.has(from)) active.ids.set(to, active.ids.get(from));
  return to;
}
function faceKey(state, t, create = false) {
  const ids = t.map(p => {
    if (create && !state.ids.has(p)) state.ids.set(p, state.next++);
    return state.ids.get(p);
  });
  return ids.includes(undefined) ? null : ids.sort((a, b) => a - b).join(',');
}
export function recordRoofSupportEmission(out, from = 0) {
  if (!active || from === out.length) return;
  const owner = Object.freeze({});
  for (let i = from; i + 2 < out.length; i += 3) {
    const key = faceKey(active, out.slice(i, i + 3), true);
    // Outer append/orientation helpers do not combine previously emitted solids.
    if (!active.faces.has(key)) active.faces.set(key, owner);
  }
}
// Refinement replaces a face with several faces at a known engine emission
// boundary. Preserve its constituent, not a new owner for the entire framed
// batch (which may contain independently overlapping solids). Unknown input
// stays unknown. This is not a geometric/nearest-owner lookup.
export function refineRoofSupportEmission(triangle, out, from) {
  if (!active) return;
  const owner = active.faces.get(faceKey(active, triangle));
  if (!owner) return;
  for (let i = from; i + 2 < out.length; i += 3) {
    active.faces.set(faceKey(active, out.slice(i, i + 3), true), owner);
  }
}
export function captureRoofSupports(run, { shareWithParent = false } = {}) {
  const previous = active, state = { ids: new WeakMap(), next: 0, faces: new Map() };
  active = state;
  try {
    const value = run(), arrays = sections(value);
    if (value?.then || !validSections(arrays)) throw new TypeError('Expected synchronous support build');
    const capture = Object.freeze({}), groups = new Map(), slots = [];
    for (const vertices of arrays) {
      const section = [];
      for (let i = 0; i < vertices.length; i += 3) {
        const t = vertices.slice(i, i + 3), owner = state.faces.get(faceKey(state, t));
        section.push(owner);
        if (owner) {
          if (!groups.has(owner)) groups.set(owner, { owner, triangles: [], snapshots: [] });
          const group = groups.get(owner);
          group.triangles.push(t); group.snapshots.push(snapshot(t));
        }
      }
      slots.push(section);
    }
    // Retain ONLY actual final triangles. A discarded primitive (or unused part
    // of one) cannot be resurrected by appending its original vertex objects.
    issued.set(capture, { originals: [value.triangles, value.padTriangles],
      arrays: arrays.map(a => a.slice()), groups, slots });
    // The normal engine may build its original supports inside an enclosing
    // observer. Share only the owned triangles it actually returned, after a
    // successful synchronous build. Discarded/unknown primitives and failed
    // captures cannot acquire ownership in the parent this way.
    if (shareWithParent && previous) {
      for (const group of groups.values()) {
        const owner = Object.freeze({});
        for (const triangle of group.triangles) {
          const key = faceKey(previous, triangle, true);
          if (!previous.faces.has(key)) previous.faces.set(key, owner);
        }
      }
    }
    return { value, capture };
  } finally { active = previous; }
}

/** Resolve original output plus unknown append-only geometry. No accepted[] or
 * caller JSON can issue ownership. Returned views cannot modify private state.
 * A partial primitive is just that: the merge service must prove its actual
 * retained output closed, not the temporary complete primitive it came from.
 */
export function roofSupportOwners(capture, built) {
  const state = issued.get(capture);
  if (!state) return { valid: false, reason: 'unissued-support-capture' };
  const arrays = sections(built);
  if (!validSections(arrays)) return { valid: false, reason: 'invalid-current-supports' };
  if (arrays.some((a, s) => a.length < state.arrays[s].length ||
    state.arrays[s].some((p, i) => a[i] !== p)))
    return { valid: false, reason: 'changed-support-generation' };
  const groups = [...state.groups.values()].map(g => ({ owner: g.owner,
    triangles: g.triangles.map(t => t.slice()),
    changed: g.triangles.some((t, i) => !same(t, g.snapshots[i])) }));
  const unknown = [];
  arrays.forEach((a, s) => {
    for (let i = 0; i < a.length; i += 3) {
      if (!state.slots[s][i / 3]) unknown.push(a.slice(i, i + 3));
    }
  });
  // Keep unknown-append diagnostics for copied arrays, but never grant them
  // ownership authority: vertex identity alone does not bind the output arrays.
  if (built?.triangles !== state.originals[0] || built?.padTriangles !== state.originals[1])
    return { valid: false, reason: 'changed-support-generation', groups: [], unknown };
  return { valid: true, groups, unknown };
}
