// Opt-in automatic side gussets (web/gusset.js autoGussets + web/fins.js):
// On an upside-down L-bracket with a tall cantilevered arm, default Auto builds
// tall walls from the build plate, while opting into autoGussets stands triangular
// gussets off the upright side face, slashing support volume by >= 40% while
// keeping the overhang held. Plate only disables autoGussets.

import { assert, block, buildTopology, analyze, fins, isClosed, MODELS, readSTL, rotX, rotY } from './_util.js';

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
