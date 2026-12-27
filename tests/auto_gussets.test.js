// Opt-in automatic side gussets (web/gusset.js autoGussets + web/fins.js):
// On an upside-down L-bracket with a tall cantilevered arm, default Auto builds
// tall walls from the build plate, while opting into autoGussets stands triangular
// gussets off the upright side face, slashing support volume by >= 40% while
// keeping the overhang held. Plate only disables autoGussets.

import { assert, block, buildTopology, analyze, fins, isClosed, MODELS, readSTL, rotX, rotY } from './_util.js';

import { gussetsStandClear, plasticOf } from '../web/fins/gussetpick.js';

const { buildFins } = fins;
const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1];

// Upside-down L-bracket: 30x8x50 mm upright + 30x15x6 mm cantilevered arm
// sitting 44 mm above the plate with 15 mm reach off the upright's +Y side.
function bracket() {
  const pos = new Float32Array([
    ...block(0, 30, 0, 8, 0, 50),
    ...block(0, 30, 8, 23, 44, 50),
  ]);
  const topo = buildTopology({ getAttribute: (k) => (k === 'position' ? { array: pos } : null) });
  const res = analyze(topo, 45, IDENTITY);
  return { topo, res };
}

Deno.test('autoGussets: default buildFins places 0 gussets and builds tall plate walls', () => {
  const { topo, res } = bracket();
  const built = buildFins(topo, res, IDENTITY, { mode: 'auto', bedPad: true });
  assert(built.fins.length > 0, 'default auto should place supports under the cantilever');
  assert(!built.fins.some((f) => f.kind === 'gusset'), 'default build must not place gussets');
  assert(built.fins.some((f) => (f.height ?? 0) > 30), 'default build should stand tall walls from the plate');
  assert(built.volume > 0, 'default build should report positive volume');
});

Deno.test('autoGussets: opt-in places side gussets, holds overhang, and cuts volume >= 40%', () => {
  const { topo, res } = bracket();
  const baseline = buildFins(topo, res, IDENTITY, { mode: 'auto', bedPad: true });
  const built = buildFins(topo, res, IDENTITY, { mode: 'auto', bedPad: true, autoGussets: true });

  const gussets = built.fins.filter((f) => f.kind === 'gusset');
  assert(gussets.length >= 2, `expected side gussets under 30 mm arm, got ${gussets.length}`);
  assert(built.triangles.length > 0, 'expected support geometry');
  assert(isClosed(built.triangles), 'auto-gusset mesh must be watertight');

  // Every gusset record carries valid triRanges indexing built.triangles.
  for (const g of gussets) {
    assert(g.triRanges?.length === 1, 'gusset missing triRanges');
    const [a, b] = g.triRanges[0];
    assert(a >= 0 && b > a && b <= built.triangles.length, `invalid triRange [${a}, ${b}]`);
    assert(g.sideTines > 0, 'gusset must have side tines into the upright');
  }

  // Minimal bare overhang left.
  assert(built.bare && built.bare.total > 0, 'expected bare readout');
  assert(built.bare.area <= built.bare.total * 0.05,
    `too much bare overhang left: ${built.bare.area.toFixed(1)} / ${built.bare.total.toFixed(1)} mm²`);

  // Major plastic savings vs tall plate walls (>= 40% reduction).
  const savings = 1 - built.volume / baseline.volume;
  assert(savings >= 0.4,
    `expected >= 40% volume reduction, got ${(savings * 100).toFixed(1)}% (${built.volume.toFixed(0)} vs ${baseline.volume.toFixed(0)} mm³)`);
});

Deno.test('autoGussets: plateOnly disables auto-gussets', () => {
  const { topo, res } = bracket();
  const built = buildFins(topo, res, IDENTITY, { mode: 'auto', bedPad: true, autoGussets: true, plateOnly: true });
  assert(!built.fins.some((f) => f.kind === 'gusset'), 'plateOnly must not place side gussets');
});

Deno.test('autoGussets: used only where it takes less plastic and leaves no more bare', () => {
  let used = 0, unchanged = 0;
  for (const [file, rot] of [['tshape', rotY(90)], ['staircase', rotY(90)], ['portal', rotX(180)], ['staircase', rotX(180)]]) {
    const pos = readSTL(Deno.readFileSync(`${MODELS}${file}.stl`));
    const topo = buildTopology({ getAttribute: (k) => (k === 'position' ? { array: pos } : null) });
    const res = analyze(topo, 45, rot), opts = { mode: 'auto', bedPad: true, layerHeight: 0.2 };
    const plain = buildFins(topo, res, rot, opts), built = buildFins(topo, res, rot, { ...opts, autoGussets: true });
    if (built.fins.some((f) => f.kind === 'gusset')) {
      used++;
      assert(built.volume < plain.volume, `${file}: ${built.volume.toFixed(0)} is not under ${plain.volume.toFixed(0)} mm³`);
      assert(built.bare.area <= plain.bare.area + 0.5, `${file}: more overhang bare`);
    } else {
      unchanged++;
      assert(built.triangles.length === plain.triangles.length, `${file}: no gusset, yet not the ordinary fins`);
    }
  }
  assert(used && unchanged, `covers both outcomes: ${used} used, ${unchanged} not`);
});

Deno.test('autoGussets: not used where an ordinary wall would run through a gusset', () => {
  // the arm turns past the upright's end, where only plate walls reach
  const pos = new Float32Array([...block(0, 30, 0, 8, 0, 60), ...block(0, 30, 8, 23, 54, 60), ...block(30, 45, 8, 23, 54, 60)]);
  const topo = buildTopology({ getAttribute: (k) => (k === 'position' ? { array: pos } : null) });
  const res = analyze(topo, 45, IDENTITY), opts = { mode: 'auto', bedPad: true, layerHeight: 0.2 };
  const plain = buildFins(topo, res, IDENTITY, opts), built = buildFins(topo, res, IDENTITY, { ...opts, autoGussets: true });
  assert(!built.fins.some((f) => f.kind === 'gusset'), 'gussets used with walls through them');
  assert(built.triangles.length === plain.triangles.length, 'not the ordinary fins');
});

Deno.test('autoGussets: a wall through a gusset is caught, one beside it is not', () => {
  const at = (...b) => { const a = block(...b), v = []; for (let i = 0; i < a.length; i += 3) v.push([a[i], a[i + 1], a[i + 2]]); return v; };
  const pair = (wall) => { const g = at(0, 1, 0, 20, 10, 40);
    return { triangles: [...g, ...wall], fins: [{ kind: 'gusset', triRanges: [[0, g.length]] }, { kind: 'prop', triRanges: [[g.length, g.length + wall.length]] }] }; };
  assert(!gussetsStandClear(pair(at(-10, 10, 9, 10, 0, 30))), 'a wall straight through');
  assert(!gussetsStandClear(pair(at(1.1, 2, 0, 20, 0, 30))), 'a wall 0.1 mm away');
  assert(gussetsStandClear(pair(at(1.5, 3, 0, 20, 0, 30))), 'a wall 0.5 mm away');
});

Deno.test('autoGussets: sway braces are not held against the gussets that leave them room', () => {
  // the gussets hold it all and leave room for four braces, the ordinary fins for two
  const pos = new Float32Array([...block(0, 9, 0, 22, 0, 133), ...block(9, 32, 5, 14, 91, 95), ...block(1, 8, 22, 35, 24, 28)]);
  const topo = buildTopology({ getAttribute: (k) => (k === 'position' ? { array: pos } : null) });
  const res = analyze(topo, 45, IDENTITY), opts = { mode: 'auto', bedPad: true, layerHeight: 0.2, autoGussets: true };
  const off = buildFins(topo, res, IDENTITY, opts), on = buildFins(topo, res, IDENTITY, { ...opts, sway: { on: true } });
  assert(on.sway.count > 0 && on.fins.some((f) => f.kind === 'gusset'), `${on.sway.count} braces, gussets turned down`);
  assert(on.bare.area <= off.bare.area + 1, `${off.bare.area.toFixed(0)} mm2 bare without Sway, ${on.bare.area.toFixed(0)} with it`);
  const walls = { ...on, fins: on.fins.filter((f) => f.kind !== 'sway') };
  assert(plasticOf(walls) > plasticOf(on) + 100, 'braces counted as the supports\' plastic');
});

Deno.test('autoGussets: the setting is undoable and saved with the part, off in older files', () => {
  const read = (f) => Deno.readTextFileSync(new URL(`../web/ui/${f}`, import.meta.url));
  assert(/FORM_IDS = \[[^\]]*'auto-gussets'/.test(read('history.js')), 'not among the undoable settings');
  assert(read('session.js').includes("'auto-gussets': false"), 'an older file would keep the page\'s own choice');
});
