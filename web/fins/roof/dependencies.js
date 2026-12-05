/** Pure build-id closure, AFTER the UI maps stable removal signatures to ids.
 * Live and parked-model filtering preserve explicit removals separately:
 * restoring a root restores only children not explicitly removed.
 * dependsOn contains actual fin ids, never positions in the fins array.
 */
export function roofRemovalClosure(fins, explicitRemoved) {
  const byId = new Map();
  for (const fin of fins) {
    if (fin.id == null || byId.has(fin.id)) {
      throw new Error("Missing or duplicate fin id");
    }
    byId.set(fin.id, fin);
  }
  const children = new Map(), removed = new Set(explicitRemoved);
  for (const fin of fins) {
    for (const root of fin.dependsOn ?? []) {
      if (!byId.has(root)) throw new Error("Missing roof root");
      if (root === fin.id) throw new Error("Self-dependent roof contact");
      if (!children.has(root)) children.set(root, []);
      children.get(root).push(fin.id);
    }
  }
  // Reject cycles rather than making an orphan/cycle look like a rooted cap.
  const visiting = new Set(), visited = new Set();
  function check(id) {
    if (visiting.has(id)) throw new Error("Cyclic roof roots");
    if (visited.has(id)) return;
    visiting.add(id);
    for (const child of children.get(id) ?? []) check(child);
    visiting.delete(id);
    visited.add(id);
  }
  for (const id of byId.keys()) check(id);
  const todo = [...removed];
  while (todo.length) {
    for (const child of children.get(todo.pop()) ?? []) {
      if (!removed.has(child)) {
        removed.add(child);
        todo.push(child);
      }
    }
  }
  return removed;
}
