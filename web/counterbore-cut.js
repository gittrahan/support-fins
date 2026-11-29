/**
 * The site's counterbore cut (#504): the steps subtracted from the part with
 * Manifold (cut.js). Finding them and their shapes is web/counterbore.js, which
 * has no boolean library so the plugins can bundle it.
 */
import { analyze, buildTopology, DEFAULT_THRESHOLD } from './overhangs.js';
import { cutNegatives, manifold } from './cut.js';
import { bridgedMask, findCounterbores, shoelace } from './counterbore.js';

/**
 * The cutters for these counterbores, as triangle soups in the part's own frame
 * (cut.js's negative parts): per counterbore the slot (the hole's width across
 * the slot direction, the recess's length along it, ceiling to t1) and the
 * rectangle round the hole (t1 to t2), both kept inside the recess outline.
 * @param w Manifold's module (cut.js manifold())
 */
export function cutters(w, bores, rot, offset) {
  const M = w.Manifold;
  // seated -> part frame: p = R^T (s - offset); Manifold takes a column-major 4x4
  const R = (r, c) => rot[c * 3 + r];
  const t = [0, 1, 2].map((r) => -(R(0, r) * offset.x + R(1, r) * offset.y + R(2, r) * offset.z));
  const toPart = [R(0, 0), R(0, 1), R(0, 2), 0, R(1, 0), R(1, 1), R(1, 2), 0, R(2, 0), R(2, 1), R(2, 2), 0, t[0], t[1], t[2], 1];
  const out = [];
  for (const b of bores) {
    const [dx, dy] = b.dir;
    const { d0, d1, n0, n1 } = b.inner;
    const ring = Math.abs(shoelace(b.outer)) > 0 ? b.outer : [...b.outer].reverse();
    const ccw = shoelace(ring) > 0 ? ring : [...ring].reverse();
    const prism = (z0, z1) => M.extrude([ccw], z1 - z0).translate([0, 0, z0]);
    // a rectangle d in [a0, a1] along the slot, n in [b0, b1] across it
    const rect = (a0, a1, b0, b1, z0, z1) => M.extrude([[
      [a0 * dx - b0 * dy, a0 * dy + b0 * dx], [a1 * dx - b0 * dy, a1 * dy + b0 * dx],
      [a1 * dx - b1 * dy, a1 * dy + b1 * dx], [a0 * dx - b1 * dy, a0 * dy + b1 * dx]]], z1 - z0).translate([0, 0, z0]);
    const big = 1e4;
    const owned = [];
    const keep = (m) => { owned.push(m); return m; };
    try {
      const below = 0.02;   // into the recess, so the cut opens cleanly from the ceiling
      const slot = keep(keep(prism(b.z - below, b.t1)).intersect(keep(rect(-big, big, n0, n1, b.z - below, b.t1))));
      const box = keep(keep(prism(b.t1 - below, b.t2)).intersect(keep(rect(d0, d1, n0, n1, b.t1 - below, b.t2))));
      const tool = keep(keep(slot.add(box)).transform(toPart));
      const mesh = tool.getMesh();
      const { vertProperties: vp, triVerts: tv, numProp: np } = mesh;
      const positions = new Float32Array(tv.length * 3);
      for (let i = 0; i < tv.length; i++) {
        positions[i * 3] = vp[tv[i] * np]; positions[i * 3 + 1] = vp[tv[i] * np + 1]; positions[i * 3 + 2] = vp[tv[i] * np + 2];
      }
      out.push({ kind: 'negative', positions });
    } finally {
      for (const m of owned) m.delete();
    }
  }
  return out;
}

/**
 * The whole step, for a host: find the part's downward counterbores as posed, cut
 * the steps, and hand back the cut part with its topology (bridged faces masked)
 * and analysis -- or null when there is nothing to step or the cut can't be made
 * (an open mesh: cut.js says why, and the part is built as modelled).
 * @param obj  { positions, colors? } in the part's own frame
 * @param opts { threshold, levels } or { threshold, layerHeight }
 * @returns { positions, colors, topology, result, bores, cutters } (cutters: the
 *          negative parts subtracted, in the part's frame)
 */
export async function stepCounterbores(obj, topo, result, rot, opts = {}) {
  const bores = findCounterbores(topo, result, rot, opts);
  if (!bores.length) return null;
  const w = await manifold();
  const extras = cutters(w, bores, rot, result.offset);
  const cut = await cutNegatives({ positions: obj.positions, colors: obj.colors ?? null, extras });
  if (cut.why || !cut.cut) return null;
  const topology = buildTopology({ getAttribute: (k) => (k === 'position' ? { array: cut.positions } : null) });
  topology.bridged = bridgedMask(topology, rot, result.offset, bores);
  return { positions: cut.positions, colors: cut.colors, topology,
    result: analyze(topology, opts.threshold ?? DEFAULT_THRESHOLD, rot), bores, cutters: extras };
}
