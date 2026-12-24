// Is the mesh closed? (buildTopology's meshHealth, web/overhangs.js): an edge an odd
// number of faces meet at borders a gap. Solids that touch, and tiny faces the weld
// folds flat, are not gaps and must not warn.
import { assert, block, blockTopo, buildTopology } from './_util.js';

const topoOf = (pos) => buildTopology({ getAttribute: (k) => (k === 'position' ? { array: pos } : null) });
const openEdges = (pos) => topoOf(Float32Array.from(pos)).meshHealth.openEdges;

Deno.test('mesh health: a closed block is watertight', () => {
  const { meshHealth } = blockTopo(0, 20, 0, 20, 0, 20);
  assert(meshHealth.openEdges === 0 && meshHealth.watertight === true, JSON.stringify(meshHealth));
});

Deno.test('mesh health: a missing triangle leaves its 3 edges open', () => {
  const { meshHealth } = topoOf(block(0, 20, 0, 20, 0, 20).slice(9));
  assert(meshHealth.openEdges === 3 && meshHealth.watertight === false, JSON.stringify(meshHealth));
});

Deno.test('mesh health: two closed cubes touching along an edge are watertight', () => {
  const n = openEdges([...block(0, 10, 0, 10, 0, 10), ...block(10, 20, 10, 20, 0, 10)]);
  assert(n === 0, `${n} open edges`);
});

Deno.test('mesh health: a third face on a closed edge is an open sheet', () => {
  assert(openEdges([...block(0, 10, 0, 10, 0, 10), 0, 0, 0, 10, 0, 0, 5, -10, -5]) === 3, 'the loose face has 3 odd edges');
});

Deno.test('mesh health: a sliver face the weld folds flat is not a gap', () => {
  // a tetrahedron with one corner split into two 0.0002 mm apart: closed, and two of
  // its faces have both of those corners
  const A = [0, 0, 0], A2 = [0.0002, 0, 0], B = [10, 0, 0], C = [0, 10, 0], D = [0, 0, 10];
  const faces = [[A, C, A2], [A2, C, B], [A, A2, D], [A2, B, D], [B, C, D], [C, A, D]];
  const topo = topoOf(Float32Array.from(faces.flat(2)));
  let folded = 0;
  for (let f = 0; f < topo.nFaces; f++) {
    const [a, b, c] = topo.vid.slice(f * 3, f * 3 + 3);
    if (a === b || b === c || a === c) folded++;
  }
  assert(folded === 2, `${folded} folded faces: the test no longer tests the weld`);
  assert(topo.meshHealth.watertight, `${topo.meshHealth.openEdges} open edges`);
});
