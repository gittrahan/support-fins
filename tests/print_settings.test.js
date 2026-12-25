// What a slicer project says it prints at (web/threemf/printsettings.js), and the strings
// that offer to match it (web/ui/projectnudge.js).
import { assert, assertEquals } from 'jsr:@std/assert';
import { readPrintSettings } from '../web/threemf/printsettings.js';
import { readThreeMF } from '../web/threemf.js';
import { zipStore } from '../web/zip.js';

const parts = (files) => new Map(Object.entries(files).map(([k, v]) => [k, new TextEncoder().encode(v)]));
const bambu = (s, more = {}) => parts({ 'Metadata/project_settings.config': JSON.stringify(s), ...more });
const BASE = { nozzle_diameter: ['0.4', '0.4'], layer_height: '0.16', initial_layer_print_height: '0.2' };

Deno.test('print settings: a Bambu / Orca project, two like nozzles read as one', () => {
  assertEquals(readPrintSettings(bambu(BASE)), { nozzle: 0.4, layerHeight: 0.16, firstLayer: 0.2 });
});

Deno.test('print settings: a PrusaSlicer project; a percent first layer is unknown', () => {
  const ini = '; first_layer_height = 50%\n; layer_height = 0.15\n; nozzle_diameter = 0.6,0.6\n; support_material_layer_height = 0.3\n';
  assertEquals(readPrintSettings(parts({ 'Metadata/Slic3r_PE.config': ini })), { nozzle: 0.6, layerHeight: 0.15, firstLayer: null });
});

Deno.test('print settings: a value that differs across the plate is unknown, not guessed', () => {
  assertEquals(readPrintSettings(bambu({ ...BASE, nozzle_diameter: ['0.4', '0.6'] })).nozzle, null);
  const own = (h) => ({ 'Metadata/model_settings.config': `<config><object id="1"><metadata key="layer_height" value="${h}"/></object></config>` });
  assertEquals(readPrintSettings(bambu(BASE, own('0.08'))).layerHeight, null);
  assertEquals(readPrintSettings(bambu(BASE, own('0.16'))).layerHeight, 0.16);
  assertEquals(readPrintSettings(bambu(BASE, { 'Metadata/layer_heights_profile.txt': 'object_id=1|0;0.2' })).layerHeight, null);
});

Deno.test('print settings: a PrusaSlicer 3 project, its objects and its printers', () => {
  const box = (layer, nozzle = 0.4, first = { is_percent: false, value: 0.2 }) => ({
    configuration: { print_settings: { layer_height: layer, first_layer_height: first }, printer_settings: { variable_layer_height: true } },
    preset: { hw_config: { tools: [{ features: { nozzle_diameter: nozzle } }] } } });
  const read = (config_containers, object_settings = { extruder: 0 }) => readPrintSettings(parts({
    'Metadata/PrusaSlicer3_project.json': JSON.stringify({ objects: [{ id: 1, volumes: [], object_settings }], config_containers }) }));
  assertEquals(read([box(0.15)]), { nozzle: 0.4, layerHeight: 0.15, firstLayer: 0.2 });
  assertEquals(read([box(0.15, 0.4, { is_percent: true, value: 50 })]).firstLayer, null);
  assertEquals(read([box(0.15), box(0.2, 0.6)]), { nozzle: null, layerHeight: null, firstLayer: 0.2 });
  assertEquals(read([box(0.15)], { layer_height: 0.1 }).layerHeight, null);
  assertEquals(read([box(0.15)], { layer_height: 0.15, support_material_layer_height: 0.3 }).layerHeight, 0.15);
  assertEquals(read([]), null);
});

Deno.test('print settings: no profile, a broken one, or an empty one', () => {
  assertEquals(readPrintSettings(parts({ '3D/3dmodel.model': '<model/>' })), null);
  assertEquals(readPrintSettings(parts({ 'Metadata/project_settings.config': '{nope' })), null);
  assertEquals(readPrintSettings(bambu({})), null);
});

Deno.test('print settings: come out of readThreeMF beside the objects', async () => {
  const model = '<model unit="millimeter"><resources><object id="1" type="model"><mesh><vertices>'
    + '<vertex x="0" y="0" z="0"/><vertex x="9" y="0" z="0"/><vertex x="0" y="9" z="0"/><vertex x="0" y="0" z="9"/></vertices>'
    + '<triangles><triangle v1="0" v2="2" v3="1"/><triangle v1="0" v2="1" v3="3"/><triangle v1="1" v2="2" v3="3"/><triangle v1="0" v2="3" v3="2"/></triangles>'
    + '</mesh></object></resources><build><item objectid="1"/></build></model>';
  const zip = async (more) => new Uint8Array(await zipStore([{ name: '3D/3dmodel.model', data: model }, ...more]).arrayBuffer());
  const got = await readThreeMF(await zip([{ name: 'Metadata/project_settings.config', data: JSON.stringify(BASE) }]));
  assertEquals([got.objects.length, got.project.layerHeight], [1, 0.16]);
  assert(!('project' in await readThreeMF(await zip([]))), 'no profile, no field');
});

Deno.test('print settings: the offer to match is translated in every locale', async () => {
  const src = await Deno.readTextFile(new URL('../web/ui/projectnudge.js', import.meta.url));
  for (const key of ['This project prints at {settings}, but the fins are set for something else. Match it?', 'Match project']) {
    assert(src.includes(key), key);
    for (const lang of ['de', 'nl', 'pt', 'zh', 'ar']) {
      const dict = (await import(`../web/i18n/${lang}.js`)).default;
      assert(dict[key] && dict[key] !== key, `${lang}: missing ${key}`);
      assertEquals(dict[key].includes('{settings}'), key.includes('{settings}'), lang);
    }
  }
});
