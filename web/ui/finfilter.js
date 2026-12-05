/** Pure filtering shared by live and parked models. Explicit spatial removals
 * stay separate from children hidden because their supporting fin is removed. */
import { matchRemoved } from './finkeys.js';
import { roofRemovalClosure } from '../fins/roof/dependencies.js';

export function matchRemoval(records, signatures) {
  const by = matchRemoved(records, signatures);
  return { by, ids: roofRemovalClosure(records, new Set(by.keys())) };
}

export function filteredTriangles(allTris, records, removed) {
  const tris = [];
  const map = [];   // triangle index → record index
  for (let i = 0; i < records.length; i++) {
    if (removed.has(records[i].id)) continue;
    for (const [lo, hi] of (records[i].triRanges ?? [])) {
      for (let t = lo; t < hi; t += 3) {
        tris.push(allTris[t], allTris[t + 1], allTris[t + 2]);
        map.push(i);
      }
    }
  }
  return { tris, map };
}


/** Highlight the complete change a click would make, including rooted contacts. */
export function removalPreviewTriangles(allTris, records, id, hidden = new Set()) {
  const affected = roofRemovalClosure(records, new Set([id]));
  const keep = records.filter(record => affected.has(record.id) && !hidden.has(record.id));
  return filteredTriangles(allTris, keep, new Set()).tris;
}
