/** Do supports stand apart? Exact, triangle to triangle, where a test on their centre
 *  lines would only be a safe guess. */
import { solidClearance } from '../inside.js';
import { buildTopology } from '../overhangs.js';

const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1], ORIGIN = { x: 0, y: 0, z: 0 };

/** For the solids in `tris` ([x, y, z] vertices, three a triangle): a test of whether
 *  another solid's keep `gap` mm off them. The solids are filed once, on the first use. */
export function apartFrom(tris, gap) {
  let topo = null;
  return (other) => {
    if (!tris.length || !other.length) return true;
    if (!topo) {
      const array = new Float32Array(tris.length * 3);
      tris.forEach((p, i) => { array[3 * i] = p[0]; array[3 * i + 1] = p[1]; array[3 * i + 2] = p[2]; });
      topo = buildTopology({ getAttribute: (k) => (k === 'position' ? { array } : null) });
    }
    return !solidClearance(topo, IDENTITY, ORIGIN, other, gap, true);
  };
}
