// Bridge counterbores in the plugins' entry (#504): the ring is left to stepped bridges
// and the steps come back for the host to take off the part (web/counterbore.js). Off
// unless a host asks, and shown only by the hosts options.json lists.
import { computeFins, OPTIONS_SCHEMA, schemaFor } from '../engine/fins_entry.js';
import { computeFinsB64, optionsSchemaJson } from '../engine/bridge.js';
import { readSTL, assert, assertClose, isClosed } from '../../../tests/_util.js';

const part = Float64Array.from(readSTL(Deno.readFileSync(new URL('../../../tests/fixtures/counterbore_down.stl', import.meta.url))));
const has = (schema) => schema.options.some((o) => o.key === 'bridgeCounterbores');

Deno.test('counterbores: only the hosts that take the steps off show the box', () => {
  assert(!has(OPTIONS_SCHEMA), 'every host\'s schema leaves it out');
  assert(has(schemaFor('cli')) && has(schemaFor('mcp')) && has(schemaFor('orca')) && has(schemaFor('cura')) && has(schemaFor('blender')) && has(schemaFor('freecad')),
    'the CLI, MCP, Orca, Cura, Blender and FreeCAD show it');
  for (const h of ['fusion', 'rhino', 'solidworks']) {
    assert(!has(schemaFor(h)), `${h} doesn't take the steps off yet`);
  }
  assert(has(schemaFor('*')), 'the settings reference lists it');
  assert(!has(JSON.parse(optionsSchemaJson())) && has(JSON.parse(optionsSchemaJson('cli'))), 'through the bridge too');
});

Deno.test('counterbores: off unless asked, the part builds as before', () => {
  const r = computeFins(part, {});
  assert(r.counterbores.length === 0 && r.stats.counterbores === 0, 'nothing stepped');
  // Auto's traced fins hold the ring as modelled; the region-by-region walls leave it bare
  assert(r.stats.unserved === 0 && r.stats.braces >= 1, `Auto holds the ring (${JSON.stringify(r.stats)})`);
  const old = computeFins(part, { traced: false }).stats;
  assert(old.unserved === 1, `the region-by-region walls report the ring bare (${old.unserved})`);
  assert(computeFins(part, { mode: 'full' }).triangles.length > 0, 'Full fins the ring');
});

Deno.test('counterbores: asked, the ring gets no fins and the steps come back to cut', () => {
  for (const mode of ['auto', 'full']) {
    const r = computeFins(part, { mode, bridgeCounterbores: true });
    assert(r.stats.counterbores === 1 && !r.stats.unserved && r.triangles.length === 0,
      `${mode}: ${r.stats.counterbores} stepped, unserved ${r.stats.unserved}, ${r.triangles.length / 9} fin triangles`);
    assert(r.overFaces.length === 0, `${mode}: nothing painted red`);
    const [slot, box] = r.counterbores;
    assert(r.counterbores.length === 2, 'the slot and the rectangle');
    // seated: the ceiling at 5 mm, layers of 0.2
    assertClose(slot.z1, 5.2, 1e-6, 'slot to the top of the first layer over the ceiling');
    assertClose(box.z0, 5.18, 1e-6, 'rectangle from just under it');
    assertClose(box.z1, 5.4, 1e-6, 'rectangle one layer more');
    assert(isClosed(slot.triangles) && isClosed(box.triangles), 'closed solids');
  }
});

Deno.test('counterbores: the steps are in the seated frame, wherever the part sits', () => {
  const moved = part.map((v, i) => v + [40, -25, 3][i % 3]);
  const a = computeFins(part, { bridgeCounterbores: true }), b = computeFins(moved, { bridgeCounterbores: true });
  assert(b.stats.counterbores === 1, 'found off the origin and off the plate');
  // the same seated steps; the part maps back with input = seated - offset
  assert(JSON.stringify(a.counterbores[0].outline) === JSON.stringify(b.counterbores[0].outline), 'same seated outline');
  assertClose(b.offset.x - a.offset.x, -40, 1e-6, 'offset x');
  assertClose(b.offset.z - a.offset.z, -3, 1e-6, 'offset z');
});

Deno.test('counterbores: on a slicer\'s own layers (a 0.3 mm first layer)', () => {
  const levels = [0, 0.3];
  while (levels.at(-1) < 20) levels.push(+(levels.at(-1) + 0.2).toFixed(6));
  const r = computeFins(part, { bridgeCounterbores: true, levels });
  assertClose(r.counterbores[0].z1, 5.3, 1e-6, 'slot layer top');
  assertClose(r.counterbores[1].z1, 5.5, 1e-6, 'rectangle layer top');
});

Deno.test('counterbores: the Python hosts get the steps through the bridge', () => {
  const bytes = new Uint8Array(part.buffer);
  let s = ''; for (const b of bytes) s += String.fromCharCode(b);
  const out = JSON.parse(computeFinsB64(btoa(s), JSON.stringify({ bridgeCounterbores: true })));
  assert(out.stats.counterbores === 1 && out.counterbores.length === 2, 'two pieces');
  assert(Array.isArray(out.counterbores[0].triangles) && out.counterbores[0].triangles.length % 9 === 0, 'a number list');
});

Deno.test('counterbores: a saved value can\'t turn it on for a host that doesn\'t cut the steps', async () => {
  const { optionsFromDialog } = await import('../engine/fins_entry.js');
  const { optionsFromDialogJson } = await import('../engine/bridge.js');
  assert(!('bridgeCounterbores' in optionsFromDialog({ bridgeCounterbores: true })), 'no host: dropped');
  assert(!('bridgeCounterbores' in optionsFromDialog({ bridgeCounterbores: true }, 'onshape')), 'a host not listed: dropped');
  assert(optionsFromDialog({ bridgeCounterbores: true }, 'cli').bridgeCounterbores === true, 'the CLI keeps it');
  assert(!('bridgeCounterbores' in JSON.parse(optionsFromDialogJson('{"bridgeCounterbores": true}'))), 'through the bridge, no host');
  assert(JSON.parse(optionsFromDialogJson('{"bridgeCounterbores": true}', 'cli')).bridgeCounterbores === true, 'through the bridge, the CLI');
});

Deno.test('counterbores: a misspelt ceilingOnMiddle is refused, not read as the default', () => {
  const pos = readSTL(Deno.readFileSync(new URL('../../../tests/fixtures/counterbore_down.stl', import.meta.url)));
  let threw = null;
  try { computeFins(pos, { bridgeCounterbores: true, ceilingOnMiddle: 'Solid' }); } catch (e) { threw = e; }
  assert(threw && /ceilingOnMiddle/.test(threw.message), 'refused');
});
