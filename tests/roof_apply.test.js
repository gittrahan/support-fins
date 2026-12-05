import { assert, block, buildTopology, analyze } from './_util.js';
import { holedRoof, rotation } from './roof_fixtures.js';
import { buildFins } from '../web/fins.js';
import { automaticTargets } from '../web/fins/coverage.js';
import { withLevels } from '../web/prop/levels.js';
import { captureRoofSupports } from '../web/fins/roof/support-ownership.js';
import { PROP } from '../web/prop/config.js';
import { appendRoofContacts, roofContactsEnabled } from '../web/fins/roof/apply.js';

Deno.test('roof append: excluded modes never inspect geometry or alter caller data', () => {
  const previous = { ...PROP };
  try {
    Object.assign(PROP, { tineDir: 'horizontal', gap: .2, footGap: .2 });
    const source = new Proxy({}, { get() { throw Error('unexpected source access'); } });
    const built = { triangles: [], fins: [], props: [], padTriangles: [],
      seating: { kind: 'face' }, tines: 0, unserved: 3 };
    const cases = [{}, { mode: 'prop' }, { mode: 'full' }, { mode: 'draw' },
      { mode: 'auto', traced: false }, { mode: 'auto', turning: { auto: true } }];
    const before = JSON.stringify(built);
    for (const opts of cases) {
      assert(!roofContactsEnabled(opts, built));
      assert(appendRoofContacts(source, source, source, opts, built, null) === built);
    }
    assert(JSON.stringify(built) === before);
  } finally { Object.assign(PROP, previous); }
});

Deno.test('roof append: requires positive FDM gaps and stable original seating', () => {
  const previous = { ...PROP };
  try {
    const opts = { mode: 'auto' }, source = new Proxy({}, {
      get() { throw Error('unexpected source access'); },
    });
    const built = { seating: { kind: 'point' }, pad: false };
    Object.assign(PROP, { tineDir: 'horizontal', gap: .2, footGap: .2 });
    assert(appendRoofContacts(source, source, source, opts, built, null) === built);
    assert(roofContactsEnabled(opts, { ...built, pad: true }));
    assert(roofContactsEnabled({ mode: 'stabilize' }));
    for (const patch of [{ tineDir: 'vertical' }, { gap: 0 }, { footGap: 0 }]) {
      Object.assign(PROP, { tineDir: 'horizontal', gap: .2, footGap: .2 }, patch);
      assert(!roofContactsEnabled(opts));
      const original = { triangles: [], fins: [], tines: 4, unserved: 2 };
      assert(appendRoofContacts(source, source, source, opts, original, null) === original);
    }
  } finally { Object.assign(PROP, previous); }
});

Deno.test('roof append: real holed roof publishes only validated public data and truthful counts', () => {
  const previous = { ...PROP };
  try {
    const array = Float32Array.from([...holedRoof(), ...block(12, 14, -1, 1, 0, 1)]);
    const topo = buildTopology({ getAttribute: () => ({ array }) });
    const analysis = analyze(topo, 50, rotation);
    const opts = { mode: 'auto', traced: true, tallRibs: false, tines: false,
      bedPad: false, layerHeight: .2,
      tunables: { propGap: .2, bottomGap: .2, iface: false, separateTines: false } };
    // The real Draw build supplies the ordinary seating/pad-only base, so this
    // fixture remains independent of the Auto pass it is testing.
    const { value: base, capture } = captureRoofSupports(() =>
      buildFins(topo, analysis, rotation, { ...opts, mode: 'draw' }));
    const targets = automaticTargets(topo, analysis, rotation);
    const snapshot = JSON.stringify({ base, analysis, targets, opts, array });
    const result = withLevels(null, () =>
      appendRoofContacts(topo, targets, rotation, opts, base, capture));
    assert(result !== base && result.fins.length > base.fins.length);
    const added = result.fins.slice(base.fins.length);
    assert(added.some(f => f.traced === 'rim'));
    assert(result.propCount === (base.propCount ?? 0) + added.length);
    assert(result.braceCount === (base.braceCount ?? 0) && result.tines === (base.tines ?? 0));
    assert(result.unserved === base.unserved && Number.isFinite(result.volume));
    assert(base.triangles.every((p, i) => result.triangles[i] === p));
    assert(snapshot === JSON.stringify({ base, analysis, targets, opts, array }));
    assert(JSON.stringify(structuredClone(result)) === JSON.stringify(result));
    assert(added.every(f => !('construction' in f) && !('captures' in f)));
    assert(result.props.slice(base.props.length).every(p =>
      !('construction' in p) && !('captures' in p)));
    assert(added.flatMap(f => f.triRanges).reduce((n, [a, b]) => n + b - a, 0) ===
      result.triangles.length - base.triangles.length);
    // A previously supported direct-engine value must keep Auto's clamping
    // semantics instead of reaching the internal scorer as an invalid value.
    const atMaximum = withLevels(null, () => appendRoofContacts(topo, targets,
      rotation, { ...opts, coverage: 1 }, base, capture));
    const aboveMaximum = withLevels(null, () => appendRoofContacts(topo, targets,
      rotation, { ...opts, coverage: 2 }, base, capture));
    assert(JSON.stringify(aboveMaximum) === JSON.stringify(atMaximum));
  } finally { Object.assign(PROP, previous); }
});

Deno.test('roof append: a bed-level block without roof proposals returns its exact base', () => {
  const previous = { ...PROP };
  try {
    const array = block(-2, 2, -2, 2, 0, 4);
    const topo = buildTopology({ getAttribute: () => ({ array }) });
    const analysis = analyze(topo, 50, rotation);
    const opts = { mode: 'auto', bedPad: false, tallRibs: false,
      tunables: { propGap: .2, bottomGap: .2, iface: false, tineDir: 'horizontal' } };
    const { value: base, capture } = captureRoofSupports(() =>
      buildFins(topo, analysis, rotation, { ...opts, mode: 'draw' }));
    assert(appendRoofContacts(topo, automaticTargets(topo, analysis, rotation),
      rotation, opts, base, capture) === base);
  } finally { Object.assign(PROP, previous); }
});
