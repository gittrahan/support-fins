// Browser-native Bambu/Orca/MakerWorld project 3MF detection and preserved export.

import { WEB, assert, assertClose, block } from './_util.js';

const { readProjectInfo, exportPreservedProject } = await import(`${WEB}threemf/project.js`);
const { readThreeMF, meshXML } = await import(`${WEB}threemf.js`);
const { zipStore, unzip } = await import(`${WEB}zip.js`);

const CORE_NS = 'http://schemas.microsoft.com/3dmanufacturing/core/2015/02';
const REL = 'http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel';
const PNG_BYTES = new Uint8Array([137, 80, 78, 71]);

function triples(flat) {
  const out = [];
  for (let i = 0; i < flat.length; i += 3) out.push([flat[i], flat[i + 1], flat[i + 2]]);
  return out;
}

function bounds(positions) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], positions[i + k]);
      hi[k] = Math.max(hi[k], positions[i + k]);
    }
  }
  return { lo, hi };
}

async function buildProject3MF({
  settings = {
    nozzle_diameter: ['0.6'],
    layer_height: '0.24',
    initial_layer_print_height: '0.28',
    enable_support: '1',
    filament_type: ['PETG'],
    printer_model: 'Bambu Lab P1S',
    sparse_infill_density: '15%',
  },
  includeSettings = true,
  objectId = 7,
  partTris = triples(block(0, 20, 0, 10, 0, 12)),
  itemTransform = '1 0 0 0 1 0 0 0 1 100 120 0',
} = {}) {
  const modelXml = '<?xml version="1.0" encoding="UTF-8"?>\n'
    + `<model unit="millimeter" xmlns="${CORE_NS}">`
    + '<resources>'
    + `<object id="${objectId}" type="model" name="bracket">${meshXML(partTris)}</object>`
    + '</resources>'
    + `<build><item objectid="${objectId}" transform="${itemTransform}" printable="1"/></build>`
    + '</model>';

  const entries = [
    { name: '[Content_Types].xml', data: '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>' },
    {
      name: '_rels/.rels',
      data: '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        + `<Relationship Id="r0" Target="/3D/3dmodel.model" Type="${REL}"/></Relationships>`,
    },
    { name: '3D/3dmodel.model', data: modelXml },
    { name: 'Metadata/plate_1.png', data: PNG_BYTES },
  ];
  if (includeSettings) {
    entries.push({
      name: 'Metadata/project_settings.config',
      data: typeof settings === 'string' ? settings : JSON.stringify(settings),
    });
  }
  const blob = zipStore(entries);
  return new Uint8Array(await blob.arrayBuffer());
}

Deno.test('readProjectInfo: extracts Bambu/Orca profile settings from 3MF bytes and Map', async () => {
  const bytes = await buildProject3MF();
  const info = await readProjectInfo(bytes);
  assert(info !== null, 'expected project info');
  assert(info.isBambuOrOrca === true, 'isBambuOrOrca should be true');
  assertClose(info.nozzle, 0.6, 1e-9, 'nozzle');
  assertClose(info.layerHeight, 0.24, 1e-9, 'layerHeight');
  assertClose(info.firstLayer, 0.28, 1e-9, 'firstLayer');
  assert(info.enableSupport === true, 'enableSupport should be true');
  assert(info.printerModel === 'Bambu Lab P1S', `printerModel=${info.printerModel}`);
  assert(info.filamentTypes.length === 1 && info.filamentTypes[0] === 'PETG',
    `filamentTypes=${JSON.stringify(info.filamentTypes)}`);

  // Passing an already-unzipped Map directly yields the same result
  const parts = await unzip(bytes);
  const fromMap = await readProjectInfo(parts);
  assert(JSON.stringify(fromMap) === JSON.stringify(info), 'Map input should match byte input');
});

Deno.test('readProjectInfo: handles scalar nozzle, printer_settings_id fallback, and invalid/missing config', async () => {
  const plainBytes = await buildProject3MF({ includeSettings: false });
  assert(await readProjectInfo(plainBytes) === null, 'plain 3MF should return null');

  const badJsonBytes = await buildProject3MF({ settings: '{not valid json' });
  assert(await readProjectInfo(badJsonBytes) === null, 'invalid JSON should return null');

  const scalarBytes = await buildProject3MF({
    settings: {
      nozzle_diameter: '0.4',
      layer_height: '0.2',
      initial_layer_print_height: '',
      enable_support: '0',
      printer_settings_id: 'Orca Custom 0.4',
      filament_type: ['PLA', '', 'PETG'],
    },
  });
  const info = await readProjectInfo(scalarBytes);
  assert(info !== null, 'expected info');
  assertClose(info.nozzle, 0.4, 1e-9, 'scalar nozzle');
  assertClose(info.layerHeight, 0.2, 1e-9, 'layerHeight');
  assert(info.firstLayer === null, 'empty firstLayer should be null');
  assert(info.enableSupport === false, 'enable_support "0" should be false');
  assert(info.printerModel === 'Orca Custom 0.4', 'fallback to printer_settings_id');
  assert(JSON.stringify(info.filamentTypes) === '["PLA","PETG"]', 'filter empty filament types');
});

Deno.test('exportPreservedProject: disables native supports, preserves assets & settings, places fins at exact coordinates', async () => {
  // Original part is [0..20, 0..10, 0..12] transformed by (+100, +120, 0) => world [100..120, 120..130, 0..12].
  // When loaded into Support Fins:
  //   centre = [110, 125, 6]
  //   unrotated analyze() seats it with offset = { x: 0, y: 0, z: 6 }
  //   so p_app = p_file - centre + offset = p_file - [110, 125, 0].
  // A fin box in app print space at x=[-2..2], y=[-1..1], z=[0..5]
  // should map back to world print space x=[108..112], y=[124..126], z=[0..5].
  const origBytes = await buildProject3MF();
  const finTris = triples(block(-2, 2, -1, 1, 0, 5));
  const centre = [110, 125, 6];
  const offset = { x: 0, y: 0, z: 6 };

  const outBlob = await exportPreservedProject(origBytes, {
    finTris,
    partName: 'bracket',
    offset,
    centre,
  });

  assert(outBlob instanceof Blob, 'should return a Blob');
  assert(outBlob.type === 'model/3mf', `blob type=${outBlob.type}, want model/3mf`);

  const outBytes = new Uint8Array(await outBlob.arrayBuffer());
  const parts = await unzip(outBytes);

  // 1. Metadata/plate_1.png preserved byte-for-byte
  const png = parts.get('Metadata/plate_1.png');
  assert(png && png.length === PNG_BYTES.length && png.every((b, i) => b === PNG_BYTES[i]),
    'Metadata/plate_1.png must be preserved byte-for-byte');

  // 2. Metadata/project_settings.config flips enable_support to "0" and preserves all other keys
  const cfg = JSON.parse(new TextDecoder().decode(parts.get('Metadata/project_settings.config')));
  assert(cfg.enable_support === '0', `enable_support=${cfg.enable_support}, want "0"`);
  assert(cfg.printer_model === 'Bambu Lab P1S', 'printer_model preserved');
  assert(JSON.stringify(cfg.filament_type) === '["PETG"]', 'filament_type preserved');
  assert(cfg.sparse_infill_density === '15%', 'unrelated settings preserved');
  assert(JSON.stringify(cfg.nozzle_diameter) === '["0.6"]', 'nozzle_diameter preserved');

  // 3. 3D/3dmodel.model assigns newId = maxId + 1 (8) and adds build item
  const modelXml = new TextDecoder().decode(parts.get('3D/3dmodel.model'));
  assert(modelXml.includes('<object id="8" type="model" name="bracket supports">'),
    'support object should get id=8 (maxId+1)');
  assert(modelXml.includes('<item objectid="8" printable="1"/>'),
    'build section should reference item objectid="8"');

  // 4. Readable back by readThreeMF() with both objects at exact world coordinates
  const parsed = await readThreeMF(outBytes);
  assert(parsed.objects.length === 2, `got ${parsed.objects.length} objects, want 2`);

  const partObj = parsed.objects.find((o) => o.name === 'bracket');
  const finObj = parsed.objects.find((o) => o.name === 'bracket supports');
  assert(partObj && finObj, `expected bracket and bracket supports, got ${parsed.objects.map((o) => o.name)}`);

  const pb = bounds(partObj.positions);
  assertClose(pb.lo[0], 100, 1e-5, 'part x min');
  assertClose(pb.hi[0], 120, 1e-5, 'part x max');
  assertClose(pb.lo[1], 120, 1e-5, 'part y min');
  assertClose(pb.hi[1], 130, 1e-5, 'part y max');
  assertClose(pb.lo[2], 0, 1e-5, 'part z min');
  assertClose(pb.hi[2], 12, 1e-5, 'part z max');

  const fb = bounds(finObj.positions);
  assertClose(fb.lo[0], 108, 1e-5, 'fin x min');
  assertClose(fb.hi[0], 112, 1e-5, 'fin x max');
  assertClose(fb.lo[1], 124, 1e-5, 'fin y min');
  assertClose(fb.hi[1], 126, 1e-5, 'fin y max');
  assertClose(fb.lo[2], 0, 1e-5, 'fin z min');
  assertClose(fb.hi[2], 5, 1e-5, 'fin z max');
});

Deno.test('exportPreservedProject: rejects non-project 3MF and respects disableNativeSupports=false', async () => {
  const plainBytes = await buildProject3MF({ includeSettings: false });
  let threw = false;
  try {
    await exportPreservedProject(plainBytes, { finTris: triples(block(0, 1, 0, 1, 0, 1)) });
  } catch (err) {
    threw = /project_settings\.config/.test(err.message);
  }
  assert(threw, 'should throw descriptive error when project_settings.config is missing');

  const origBytes = await buildProject3MF();
  const keptBlob = await exportPreservedProject(origBytes, {
    finTris: [],
    disableNativeSupports: false,
  });
  const parts = await unzip(new Uint8Array(await keptBlob.arrayBuffer()));
  const cfg = JSON.parse(new TextDecoder().decode(parts.get('Metadata/project_settings.config')));
  assert(cfg.enable_support === '1', 'disableNativeSupports=false should keep enable_support="1"');
});
