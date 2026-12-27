// Sway braces stand where the supports leave room (web/fins/swayroom.js). Their feet are
// found before the fins, and used to keep the fins out of overhangs nothing else held:
// an upside-down L lost 272 of its 450 mm2 the moment Sway was ticked.

import { analyze, assert, block, buildTopology, fins, loadModel, MODELS, readSTL, rotX, rotY } from './_util.js';
import { apartFrom } from '../web/fins/apart.js';

const ID = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const topoOf = (...blocks) => {
  const array = new Float32Array(blocks.flatMap((b) => [...block(...b)]));
  return buildTopology({ getAttribute: (k) => (k === 'position' ? { array } : null) });
};
const STL = (name) => readSTL(Deno.readFileSync(`${MODELS}${name}.stl`));
const bracket = () => topoOf([0, 30, 0, 8, 0, 50], [0, 30, 8, 23, 44, 50]);
const build = (topo, rot, mode, sway) => fins.buildFins(topo, analyze(topo, 45, rot), rot,
  { mode, bedPad: true, layerHeight: 0.2, ...(sway ? { sway: { on: true } } : {}) });

const CASES = [['upside-down L', bracket(), ID], ['mushroom', topoOf([20, 40, 20, 40, 0, 60], [0, 60, 0, 60, 60, 66]), ID],
  ['lbracket', loadModel('lbracket'), rotY(90)],
  ['portal', loadModel('portal'), rotY(90)], ['cylinder', loadModel('cylinder'), rotX(90)], ['staircase', loadModel('staircase'), rotY(90)]];

for (const mode of ['auto', 'full']) {
  Deno.test(`sway room (${mode}): turning Sway on leaves no more overhang bare`, () => {
    for (const [name, topo, rot] of CASES) {
      const off = build(topo, rot, mode, false), on = build(topo, rot, mode, true);
      assert(on.bare.area <= off.bare.area + (on.sway.count ? 0.1 * off.bare.total : 5), `${name}: ${off.bare.area.toFixed(0)} mm2 bare without Sway, ${on.bare.area.toFixed(0)} with it`);
    }
  });
}

Deno.test('sway room: braces that cost no overhang still stand', () => {
  const b = build(bracket(), ID, 'auto', true);
  assert(b.sway.count >= 2, `${b.sway.count} braces on the L`);
  assert(b.fins.filter((f) => f.kind === 'prop').length >= 4, 'the fins under the arm');
});

Deno.test('sway room: a part with nothing to hold keeps every brace', () => {
  const b = build(topoOf([0, 20, 0, 20, 0, 80]), ID, 'auto', true);
  assert(b.sway.count >= 4 && b.sway.skipped === 0, `${b.sway.count} braces, ${b.sway.skipped} skipped`);
});

Deno.test('sway room: a fin on the far side of a thin plate leaves the near side its brace', () => {
  const b = build(topoOf([0, 60, 0, 5, 0, 150], [0, 60, 5, 25, 144, 150]), ID, 'auto', true);
  assert(b.sway.count >= 1, `${b.sway.count} braces: ${b.sway.reason}`);
});

Deno.test('sway room: the braces keep a clear 1 mm off every other support', () => {
  let near = 0;
  // (the last two: a fin's wide foot, and its cross rib, reach where its centre line doesn't)
  for (const [name, topo, rot] of [...CASES, ['wide foot', topoOf([0, 24, 0, 27, 0, 113], [7, 14, 27, 35, 100, 105]), ID],
    ['cross rib', topoOf([0, 10, 0, 22, 0, 93], [3, 11, 22, 31, 54, 59], [2, 11, 22, 28, 71, 75], [10, 24, 0, 6, 87, 91]), ID]]) {
    const b = build(topo, rot, 'auto', true), own = [], others = [];
    for (const f of b.fins) for (const [i, j] of f.triRanges) (f.kind === 'sway' ? own : others).push(...b.triangles.slice(i, j));
    if (!own.length) continue;
    near++;
    assert(apartFrom(others, 0.99)(own), `${name}: a brace stands against a fin`);
  }
  assert(near >= 3, `only ${near} poses with braces`);
});

Deno.test('sway room: the only braces a pose can have keep their places over a tenth of an overhang, no more', () => {
  const big = buildTopology({ getAttribute: (k) => (k === 'position' ? { array: STL('lbracket').map((v) => v * 2) } : null) });
  const off = build(big, rotY(35), 'auto', false), on = build(big, rotY(35), 'auto', true);
  assert(on.sway.count >= 1, `no brace: ${on.sway.reason}`);
  assert(on.bare.area > off.bare.area + 5 && on.bare.area <= off.bare.area + 0.1 * on.bare.total, `${off.bare.area.toFixed(0)} -> ${on.bare.area.toFixed(0)} of ${on.bare.total.toFixed(0)} mm2`);
});

Deno.test('sway room: where no brace can stand, the fins are the ones without Sway', () => {
  let none = 0;
  for (const mode of ['auto', 'full']) for (const [name, topo, rot] of [...CASES, ['portal Y30', loadModel('portal'), rotY(30)], ['hexprism', loadModel('hexprism'), rotY(-90)]]) {
    const off = build(topo, rot, mode, false), on = build(topo, rot, mode, true);
    if (on.sway.count) continue;
    none++;
    assert(JSON.stringify(on.triangles) === JSON.stringify(off.triangles), `${name} (${mode}): other fins, and no brace to show for it`);
  }
  assert(none > 0, 'no such pose here');
});

Deno.test('sway room: with no spot left, the reason is the supports, not the model', () => {
  const collar = topoOf([10, 22, 10, 22, 0, 150], [0, 32, 0, 32, 142, 150]);
  const b = build(collar, ID, 'auto', true);
  assert(b.sway.count === 0, `precondition: ${b.sway.count} braces`);
  assert(/supports under the overhangs/.test(b.sway.reason), `reason: ${b.sway.reason}`);
});
