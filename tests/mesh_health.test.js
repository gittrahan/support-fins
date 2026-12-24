// Zero-overhead mesh watertightness check in buildTopology (web/overhangs.js):
// counts open boundary edges (1 incident face) and non-manifold edges (> 2
// incident faces) during the existing edge weld pass.
import { assert, block, blockTopo, buildTopology } from './_util.js';

const topoOf = (pos) => buildTopology({ getAttribute: (k) => (k === 'position' ? { array: pos } : null) });

Deno.test('closed block is watertight with zero open or non-manifold edges', () => {
  const topo = blockTopo(0, 20, 0, 20, 0, 20);
  assert(topo.meshHealth, 'meshHealth missing on topology');
  assert(topo.meshHealth.openEdges === 0, `expected 0 openEdges, got ${topo.meshHealth.openEdges}`);
  assert(topo.meshHealth.nonManifoldEdges === 0, `expected 0 nonManifoldEdges, got ${topo.meshHealth.nonManifoldEdges}`);
  assert(topo.meshHealth.watertight === true, 'expected closed block to be watertight');
});

Deno.test('open box (one triangle removed) reports 3 open edges and not watertight', () => {
  const full = block(0, 20, 0, 20, 0, 20);
  const open = full.slice(9); // drop the first triangle (9 floats = 3 vertices)
  const topo = topoOf(open);
  assert(topo.meshHealth.openEdges === 3, `expected 3 openEdges, got ${topo.meshHealth.openEdges}`);
  assert(topo.meshHealth.nonManifoldEdges === 0, `expected 0 nonManifoldEdges, got ${topo.meshHealth.nonManifoldEdges}`);
  assert(topo.meshHealth.watertight === false, 'expected open box not to be watertight');
});

Deno.test('non-manifold T-junction (3 triangles sharing an edge) reports nonManifoldEdges >= 1 and not watertight', () => {
  // Three triangles meeting along the shared edge (0,0,0) -> (10,0,0)
  const pos = new Float32Array([
    0, 0, 0,  10, 0, 0,  5, 10, 0,
    0, 0, 0,  10, 0, 0,  5, -10, 0,
    0, 0, 0,  10, 0, 0,  5, 0, 10,
  ]);
  const topo = topoOf(pos);
  assert(topo.meshHealth.nonManifoldEdges >= 1, `expected nonManifoldEdges >= 1, got ${topo.meshHealth.nonManifoldEdges}`);
  assert(topo.meshHealth.nonManifoldEdges === 1, `expected exactly 1 shared non-manifold edge, got ${topo.meshHealth.nonManifoldEdges}`);
  assert(topo.meshHealth.watertight === false, 'expected T-junction not to be watertight');
});

Deno.test('two closed cubes sharing a single edge have 0 open edges but 1 non-manifold edge', () => {
  const a = block(0, 10, 0, 10, 0, 10);
  const b = block(10, 20, 10, 20, 0, 10); // meets cube `a` along the vertical edge x=10, y=10, z=[0,10]
  const pos = new Float32Array(a.length + b.length);
  pos.set(a, 0);
  pos.set(b, a.length);
  const topo = topoOf(pos);
  assert(topo.meshHealth.openEdges === 0, `expected 0 openEdges, got ${topo.meshHealth.openEdges}`);
  assert(topo.meshHealth.nonManifoldEdges === 1, `expected 1 nonManifoldEdge, got ${topo.meshHealth.nonManifoldEdges}`);
  assert(topo.meshHealth.watertight === false, 'expected edge-touching cubes not to be watertight');
});
