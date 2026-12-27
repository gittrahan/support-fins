// Sway braces stand where the supports leave room (web/fins/swayroom.js). Their feet are
// found before the fins, and used to keep the fins out of overhangs nothing else held:
// an upside-down L lost 272 of its 450 mm2 the moment Sway was ticked.

import { analyze, assert, block, buildTopology, fins, loadModel, rotX, rotY } from './_util.js';

const ID = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const topoOf = (...blocks) => {
  const array = new Float32Array(blocks.flatMap((b) => [...block(...b)]));
  return buildTopology({ getAttribute: (k) => (k === 'position' ? { array } : null) });
};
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
      assert(on.bare.area <= off.bare.area + 12, `${name}: ${off.bare.area.toFixed(0)} mm2 bare without Sway, ${on.bare.area.toFixed(0)} with it`);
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

Deno.test('sway room: with no spot left, the reason is the supports, not the model', () => {
  const b = build(loadModel('cylinder'), rotX(90), 'auto', true);
  assert(b.sway.count === 0, `precondition: ${b.sway.count} braces`);
  assert(/supports under the overhangs/.test(b.sway.reason), `reason: ${b.sway.reason}`);
});
