/**
 * Auto gussets (gusset.js autoGussets), the choice: the pose is built with and without
 * them, and theirs is used only when it is better on the finished mesh -- less plastic,
 * no more overhang left bare, and nothing standing in or against a gusset. A wall
 * through a gusset prints as one piece with it and doesn't break away. On a bracket
 * they save most of the plastic; on many shapes they only add to the walls.
 */
import { solidClearance } from '../inside.js';
import { buildTopology } from '../overhangs.js';
import { PROP } from '../prop/config.js';

const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1], ORIGIN = { x: 0, y: 0, z: 0 };
const BARE_SLACK = 0.5;   // mm2 more bare overhang that still counts as "no more"

function meshVolume(tris) {
  let v = 0;
  for (let i = 0; i + 2 < tris.length; i += 3) {
    const a = tris[i], b = tris[i + 1], c = tris[i + 2];
    v += a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
  }
  return Math.abs(v) / 6;
}

/** All the plastic a build adds: walls, fill, ribs, braces, gussets and pad. */
export const plasticOf = (built) => meshVolume(built.triangles) + meshVolume(built.padTriangles ?? []);

/** Is every gusset at least "Side clearance" from every other support, as the walls are
 *  from each other? Exact, triangle to triangle. */
export function gussetsStandClear(built) {
  const own = [], others = [...(built.padTriangles ?? [])];
  for (const f of built.fins) {
    const to = f.kind === 'gusset' ? own : others;
    for (const [a, b] of f.triRanges) for (let i = a; i < b; i++) to.push(built.triangles[i]);
  }
  if (!own.length || !others.length) return true;
  const array = new Float32Array(own.length * 3);
  own.forEach((p, i) => { array[3 * i] = p[0]; array[3 * i + 1] = p[1]; array[3 * i + 2] = p[2]; });
  const topo = buildTopology({ getAttribute: (k) => (k === 'position' ? { array } : null) });
  return !solidClearance(topo, IDENTITY, ORIGIN, others, PROP.sideClear - 0.01, true);
}

/** `build(opts)` builds the pose; returns the build to use. `measureBare`: both report
 *  their bare overhang by the same measure (Full's fill pass otherwise keeps its own). */
export function pickGussets(opts, build) {
  if (opts.plateOnly || !['auto', 'stabilize', 'full'].includes(opts.mode)) return build({ ...opts, autoGussets: false });
  const plain = build({ ...opts, autoGussets: false, measureBare: true });
  const gussets = build({ ...opts, measureBare: true });
  return gussets.fins.some((f) => f.kind === 'gusset')
    && plasticOf(gussets) < plasticOf(plain)
    && (gussets.bare?.area ?? 0) <= (plain.bare?.area ?? 0) + BARE_SLACK
    && gussetsStandClear(gussets) ? gussets : plain;
}
