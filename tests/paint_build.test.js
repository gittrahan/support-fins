// Paint on a real overhang: every wall it lays is one drawnWall accepts, and the walls
// sit under the painted faces.
import { assert, block, buildTopology, analyze } from './_util.js';
const { paintedLines, holdable } = await import('../web/paintwalls.js');
const { drawnWall } = await import('../web/draw.js');
Deno.test('paint: walls laid under a T-shaped overhang build', () => {
  // a post with a wide arm over open air: the arm's underside is the paint
  const arr = Float32Array.from([...block(0, 10, 0, 10, 0, 20), ...block(-20, 30, 0, 10, 20, 26)]);
  const topo = buildTopology({ getAttribute: () => ({ array: arr }) });
  const tris = Float64Array.from(topo.pos);
  const faces = [];
  for (let f = 0; f < topo.nFaces; f++) if (holdable(tris, f)) faces.push(f);
  assert(faces.length >= 2, `holdable faces: ${faces.length}`);
  const opts = { under: true };
  const { lines } = paintedLines(tris, faces, topo, (a, b) => drawnWall(a, b, tris, 0, opts).ok);
  assert(lines.length >= 1, 'a wall under the arm');
  for (const { a, b } of lines) {
    assert(a[2] >= 19.9 && b[2] >= 19.9, `contact on the arm's underside: ${a[2]}`);
    assert(drawnWall(a, b, tris, 0, opts).ok, 'builds');
  }
});
