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
Deno.test('paint: a dab on one arm puts no wall under the other, though one big face spans both', () => {
  // two arms hanging off a post, their undersides one face -- painted whole by any dab
  const arr = Float32Array.from([...block(0, 10, 0, 10, 0, 20), ...block(-30, 40, 0, 10, 20, 26)]);
  const topo = buildTopology({ getAttribute: () => ({ array: arr }) });
  const tris = Float64Array.from(topo.pos);
  const faces = [];
  for (let f = 0; f < topo.nFaces; f++) if (holdable(tris, f)) faces.push(f);
  const dabs = [-25, -22, -19, -16].map((x) => [x, 5, 20]);
  const { lines } = paintedLines(tris, faces, topo, (a, b) => drawnWall(a, b, tris, 0, { under: true }).ok, { dabs, radius: 4 });
  assert(lines.length >= 1, 'a wall under the painted arm');
  for (const { a, b } of lines) assert(Math.max(a[0], b[0]) <= -12 + 1e-6, `a wall reaches the other arm: x ${a[0]}..${b[0]}`);
});
Deno.test('paint: painted walls keep `under` through undo, a saved session and the rebuild', async () => {
  const read = (f) => Deno.readTextFile(new URL(`../web/${f}`, import.meta.url));
  const walls = await read('ui/walls.js');
  assert(/under: true \}\)\);/.test(walls) || /, under: true \}\)\)/.test(walls), 'commitPaint no longer stores under on a painted wall');
  assert(/w\.under \? \{ \.\.\.drawOpts, under: true \}/.test(walls), 'sweepDrawn no longer re-stands a painted wall with under');
  assert(/w\.under \? \{ under: true \}/.test(walls), 'the eraser drops under from the pieces it keeps');
  assert((await read('ui/history.js')).match(/w\.under \? \{ under: true \}/g)?.length === 2, 'undo / redo drop under');
  const session = await read('ui/session.js');
  assert(/d\.under \? \{ under: true \}/.test(session) && /w\.under === true/.test(session), 'a saved session drops under');
});
