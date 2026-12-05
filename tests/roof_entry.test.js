import { assert, block, buildTopology, analyze, isClosed, isOriented, readSTL } from './_util.js';
import { holedRoof, rotation } from './roof_fixtures.js';
import { buildFins } from '../web/fins.js';
import { PROP } from '../web/prop/config.js';
import { CUT } from '../web/cutout.js';
import { writeBinarySTL } from '../web/stl.js';
import { splitInterface } from '../web/prop/crest.js';
import { partitionSupportMaterials } from '../web/support-materials.js';

const equal = (a, b) => assert(JSON.stringify(a) === JSON.stringify(b));
function input(tunables = {}, xyScale = 1.5) {
  // The original 12 mm annulus is already fully served by ordinary fins.
  // Widen it without changing Z so real roof contacts must add coverage.
  const roof = holedRoof({ xyScale });
  const vertices = Array.from({ length: roof.length / 3 }, (_, i) => roof.slice(3 * i, 3 * i + 3));
  assert(isClosed(vertices) && isOriented(vertices), 'procedural source must be closed and outward');
  const array = Float32Array.from([...roof, ...block(12 * xyScale, 12 * xyScale + 2, -1, 1, 0, 1)]);
  const topo = buildTopology({ getAttribute: () => ({ array }) });
  const result = analyze(topo, 50, rotation);
  const opts = { mode: 'auto', traced: true, tines: false, bedPad: false,
    tallRibs: false, layerHeight: .2, coverage: .5,
    tunables: { propGap: .2, bottomGap: .2, tineDir: 'horizontal',
      nozzle: .4, wallLines: 2, cutout: 'none', iface: false, separateTines: false, ...tunables } };
  return { topo, result, opts };
}
const added = built => built.fins.filter(f => ['rim', 'support-cap'].includes(f.traced));

Deno.test('roof entry: automatic contacts survive the actual worker, inline build and STL export', async () => {
  const previous = { ...PROP }, cut = { ...CUT }, f = input();
  const worker = new Worker(new URL('../web/finworker.js', import.meta.url).href, { type: 'module' });
  try {
    const before = JSON.stringify({ pos: f.topo.pos, result: f.result, opts: f.opts });
    const reply = await new Promise((resolve, reject) => {
      worker.onmessage = ({ data }) => resolve(data);
      worker.onerror = event => reject(new Error(event.message));
      worker.postMessage({ id: 482, topology: f.topo, result: f.result, rot: rotation, opts: f.opts });
    });
    assert(reply.id === 482 && !reply.error, reply.error);
    const inline = buildFins(f.topo, f.result, rotation, f.opts);
    equal(reply.built, inline);
    assert(added(inline).length > 0, 'normal entry did not add the procedural roof contacts');
    equal(structuredClone(inline), inline);
    assert(JSON.stringify({ pos: f.topo.pos, result: f.result, opts: f.opts }) === before);
    for (const fin of added(inline)) {
      assert(!('construction' in fin) && !('captures' in fin));
      const triangles = fin.triRanges.flatMap(([a, b]) => inline.triangles.slice(a, b));
      assert(isClosed(triangles) && isOriented(triangles), 'added contact must remain a closed outward solid');
    }
    const stl = new Uint8Array(await writeBinarySTL(inline.triangles).arrayBuffer());
    const restored = readSTL(stl), original = inline.triangles.flatMap(p => p.slice(0, 3));
    assert(restored.length === original.length);
    assert(original.every((v, i) => Math.abs(restored[i] - v) < 1e-5), 'STL lost roof coordinates');
    equal(buildFins(f.topo, f.result, rotation, f.opts), inline);
  } finally { worker.terminate(); Object.assign(PROP, previous); Object.assign(CUT, cut); }
});

Deno.test('roof entry: new interface solids retain their roles through material partitioning', async () => {
  const previous = { ...PROP }, cut = { ...CUT };
  try {
    const f = input({ iface: 'all', separateTines: true });
    const built = buildFins(f.topo, f.result, rotation, f.opts), fins = added(built);
    assert(fins.length > 0, 'interface setting silently disabled new contacts');
    const triangles = fins.flatMap(fin => fin.triRanges.flatMap(([a, b]) => built.triangles.slice(a, b)));
    const { body, iface } = splitInterface(triangles);
    assert(body.length > 0 && iface.length > 0, 'new contacts lost body or interface role');
    assert(isClosed(body) && isClosed(iface) && isOriented(body) && isOriented(iface));
    const parts = await partitionSupportMaterials(triangles);
    assert(parts.parts.some(part => part.role === 'body') && parts.parts.some(part => part.role === 'interface'));
    assert(parts.parts.every(part => part.role !== 'tine'), 'tines disabled in this fixture');
    equal(await partitionSupportMaterials(structuredClone(triangles)), parts);
  } finally { Object.assign(PROP, previous); Object.assign(CUT, cut); }
});

Deno.test('roof entry: mode exclusions and a prior resin build cannot leak into the next FDM build', () => {
  const previous = { ...PROP }, cut = { ...CUT };
  try {
    const f = input(), normal = buildFins(f.topo, f.result, rotation, f.opts);
    assert(added(normal).length > 0);
    for (const opts of [
      { ...f.opts, mode: 'draw' }, { ...f.opts, mode: 'prop' }, { ...f.opts, mode: 'full' },
      { ...f.opts, traced: false },
      { ...f.opts, tunables: { ...f.opts.tunables, tineDir: 'vertical' } },
    ]) {
      const built = buildFins(f.topo, f.result, rotation, opts);
      assert(added(built).length === 0, 'out-of-scope mode acquired extra roof contacts');
      equal(buildFins(f.topo, f.result, rotation, f.opts), normal);
    }
  } finally { Object.assign(PROP, previous); Object.assign(CUT, cut); }
});

Deno.test('roof entry: a fully served annulus does not acquire redundant contacts', () => {
  const previous = { ...PROP }, cut = { ...CUT };
  try {
    const f = input({}, 1), built = buildFins(f.topo, f.result, rotation, f.opts);
    assert(built.fins.length > 0 && built.fins.every(fin => fin.traced === 'fin'));
    assert(built.bare.total > 0 && built.bare.area === 0 && built.unserved === 0);
    assert(added(built).length === 0, 'fully served roof acquired redundant contacts');
    equal(buildFins(f.topo, f.result, rotation, f.opts), built);
  } finally { Object.assign(PROP, previous); Object.assign(CUT, cut); }
});
