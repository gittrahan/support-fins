// Rooted contacts must disappear with their supporting fin in live, parked and
// exported geometry. Explicit removal keys remain independent for undo/restore.
import { assert } from './_util.js';
import { assignKeys } from '../web/ui/finkeys.js';
import { filteredTriangles, matchRemoval, removalPreviewTriangles } from '../web/ui/finfilter.js';

const equal = (a, b) => assert(JSON.stringify(a) === JSON.stringify(b), `${JSON.stringify(a)} != ${JSON.stringify(b)}`);
const ids = set => [...set].sort((a, b) => a - b);

function fixture({ renumber = false, pose = 0, gap = 0 } = {}) {
  const root = renumber ? 91 : 7, child = renumber ? 4 : 38, other = renumber ? 13 : 2;
  const vertices = Array.from({ length: 12 }, (_, i) => [i, i % 3, 10, 'wall', 2]);
  const records = assignKeys([
    { id: child, kind: 'prop', height: 3 - gap, line: [[2 + pose, 0, 13 - gap], [2 + pose, 4, 13 - gap]], triRanges: [[3, 6]], dependsOn: [root] },
    { id: other, kind: 'prop', height: 10 - gap, line: [[pose, 8, 10 - gap], [10 + pose, 8, 10 - gap]], triRanges: [[6, 9]] },
    { id: root, kind: 'prop', height: 10 - gap, line: [[pose, 0, 10 - gap], [10 + pose, 0, 10 - gap]], triRanges: [[0, 3], [9, 12]] },
  ]);
  return { vertices, records, root, child, other, sig: id => records.find(r => r.id === id).sig };
}

Deno.test('roof removal: root hides its child without storing an extra removal', () => {
  const f = fixture(), explicit = new Set([f.sig(f.root)]), before = JSON.stringify(f.records);
  const removed = matchRemoval(f.records, explicit);
  equal(ids(removed.ids), [7, 38]);
  equal([...removed.by], [[7, f.sig(7)]]);
  equal([...explicit], [f.sig(7)]);
  const kept = filteredTriangles(f.vertices, f.records, removed.ids);
  equal(kept.tris, f.vertices.slice(6, 9));
  equal(kept.map, [1]);
  assert(kept.tris[0] === f.vertices[6], 'payload-bearing vertices were copied or replaced');
  assert(JSON.stringify(f.records) === before, 'filter mutated records');
});

Deno.test('roof removal: removing only a child retains the root and unrelated fins', () => {
  const f = fixture(), removed = matchRemoval(f.records, new Set([f.sig(f.child)]));
  equal(ids(removed.ids), [38]);
  const kept = filteredTriangles(f.vertices, f.records, removed.ids);
  equal(kept.tris, [...f.vertices.slice(6, 9), ...f.vertices.slice(0, 3), ...f.vertices.slice(9, 12)]);
  equal(kept.map, [1, 2, 2]);
});

Deno.test('roof removal: restoring root preserves an explicitly removed child; undo restores both', () => {
  const f = fixture(), childSnapshot = [f.sig(f.child)], bothSnapshot = [...childSnapshot, f.sig(f.root)];
  equal(ids(matchRemoval(f.records, new Set(bothSnapshot)).ids), [7, 38]);
  equal(ids(matchRemoval(f.records, new Set(childSnapshot)).ids), [38]);
  equal(ids(matchRemoval(f.records, new Set()).ids), []);
  // Undo/redo persist only keys. No implicit dependent removal enters snapshots.
  equal(ids(matchRemoval(f.records, new Set(bothSnapshot)).ids), [7, 38]);
});

Deno.test('roof removal: rebuild uses current root ids and leaves another pose untouched', () => {
  const a = fixture(), saved = new Set([a.sig(a.root)]);
  const b = fixture({ renumber: true, gap: .1 });
  equal(ids(matchRemoval(b.records, saved).ids), [4, 91]);
  const c = fixture({ renumber: true, pose: 100 });
  equal(ids(matchRemoval(c.records, saved).ids), []);
  equal(ids(matchRemoval(a.records, saved).ids), [7, 38]);
});

Deno.test('roof removal: parked clone and live filtering retain identical export vertices', () => {
  const f = fixture(), saved = new Set([f.sig(f.root)]);
  const live = filteredTriangles(f.vertices, f.records, matchRemoval(f.records, saved).ids);
  const parkedRecords = assignKeys(structuredClone(f.records));
  const parked = filteredTriangles(f.vertices, parkedRecords, matchRemoval(parkedRecords, saved).ids);
  equal(parked, live);
  assert(parked.tris.every((v, i) => v === live.tris[i]));
});

Deno.test('roof removal: root hover previews its child; child hover previews only itself', () => {
  const f = fixture();
  equal(removalPreviewTriangles(f.vertices, f.records, f.root), [...f.vertices.slice(3, 6), ...f.vertices.slice(0, 3), ...f.vertices.slice(9, 12)]);
  equal(removalPreviewTriangles(f.vertices, f.records, f.child), f.vertices.slice(3, 6));
});

Deno.test('roof removal: legacy records without dependencies retain original filtering', () => {
  const f = fixture();
  delete f.records[0].dependsOn;
  const removed = matchRemoval(f.records, new Set([f.sig(f.root)]));
  equal(ids(removed.ids), [7]);
  equal(filteredTriangles(f.vertices, f.records, removed.ids).tris, f.vertices.slice(3, 9));
});

Deno.test('roof removal: root hover does not resurrect a child already removed explicitly', () => {
  const f = fixture(), hidden = matchRemoval(f.records, new Set([f.sig(f.child)])).ids;
  equal(removalPreviewTriangles(f.vertices, f.records, f.root, hidden),
    [...f.vertices.slice(0, 3), ...f.vertices.slice(9, 12)]);
  equal(ids(hidden), [38]);
});
