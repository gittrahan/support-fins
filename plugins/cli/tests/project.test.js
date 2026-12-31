import { deflateRawSync } from 'node:zlib';
import { run } from '../cli.js';
import { ProjectZip } from '../project-zip.js';
import { checkProjectOutput, writeProject } from '../project-io.js';
import { openProjectCache } from '../project-cache.js';
import { subtractProjectNegatives } from '../project-analysis.js';
import { bakeProjectObject } from '../project-bake-input.js';
import { bakeFixture } from './_bake-fixture.js';
import { roofBody } from './_turning-fixture.js';
import { xmlTree, children, child, metadata, editXML, escapeXML, insert } from '../project-xml.js';
import { readThreeMF, readThreeMFParts, meshXML } from '../../../web/threemf.js';
import { zipStore } from '../../../web/zip.js';
import { cutNegatives, setManifoldWasm } from '../../../web/cut.js';
import { computeFins, optionsFromDialog } from '../../shared/engine/fins_entry.js';
import { assert, assertClose, block, readSTL, MODELS } from '../../../tests/_util.js';

const ROOT = '3D/3dmodel.model', CONFIG = 'Metadata/model_settings.config';
const SETTINGS = 'Metadata/project_settings.config', SUPPORTS = '3D/SupportFins/supports.model';
const CORE = 'http://schemas.microsoft.com/3dmanufacturing/core/2015/02';
const PROD = 'http://schemas.microsoft.com/3dmanufacturing/production/2015/06';
const RELS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const bytes = (s) => new TextEncoder().encode(s);
const triples = (flat) => Array.from({ length: flat.length / 3 }, (_, i) => Array.from(flat.slice(i * 3, i * 3 + 3)));
const equal = (a, b, label) => assert(a.length === b.length && a.every((v, i) => v === b[i]), label);

// Real compressed entries (also a Unicode name, opaque binary content and a ZIP
// comment), so a test cannot pass by rebuilding everything with zipStore.
async function compressed(files) {
  const zip = new ProjectZip(new Uint8Array(await zipStore(files).arrayBuffer()));
  const chunks = [], records = [];
  let offset = 0;
  for (const e of zip.entries.values()) {
    const header = zip.bytes.slice(e.offset, e.start), raw = deflateRawSync(await zip.read(e.name));
    const h = new DataView(header.buffer);
    h.setUint16(8, 8, true); h.setUint32(18, raw.length, true);
    const record = e.record.slice(), r = new DataView(record.buffer);
    r.setUint16(10, 8, true); r.setUint32(20, raw.length, true); r.setUint32(42, offset, true);
    chunks.push(header, raw); records.push(record); offset += header.length + raw.length;
  }
  const comment = bytes('test archive comment'), end = new Uint8Array(22 + comment.length), v = new DataView(end.buffer);
  v.setUint32(0, 0x06054b50, true); v.setUint16(8, records.length, true); v.setUint16(10, records.length, true);
  v.setUint32(12, records.reduce((n, r) => n + r.length, 0), true); v.setUint32(16, offset, true);
  v.setUint16(20, comment.length, true); end.set(comment, 22);
  return new Uint8Array(await new Blob([...chunks, ...records, end]).arrayBuffer());
}

// `negative` deliberately reclassifies the only body (a malformed empty object).
// `cutters` adds real negative components alongside the printable body.
async function fixture({ duplicate = false, negative = false, variable = null, layer = '0.16', printable = true, mirror = false,
  app = 'BambuStudio-02.04.00.70', sequence = 'by layer', plateSequence = null,
  plateIDs = [1, 2], emptyPlates = [], together = false, sameName = false, steep = false, nozzle = ['0.4'], positions = null,
  cutters = [], upright = false, savedSettings = {}, body = 'a' } = {}) {
  const cube = triples(positions ?? block(0, 20, 0, 20, 0, 20));
  const q = upright ? 1 : steep ? 0.5 : Math.SQRT1_2, s = upright ? 0 : steep ? Math.sqrt(3) / 2 : q;
  const resource = (id, file) => `<object id="${id}" type="model" p:UUID="original-${id}"><components>`
    + `<component objectid="1" p:path="/3D/Objects/${file}.model" transform="1 0 0 0 1 0 0 0 1 0 0 0"/>`
    + (id === 10 ? cutters.map((c, i) => Array.from({ length: c.repeat ?? 1 }, () =>
      `<component objectid="${i + 2}" p:path="/3D/Objects/cutter${i}.model" transform="${c.transform ?? '1 0 0 0 1 0 0 0 1 0 0 0'}"/>`).join('')).join('') : '')
    + '</components></object>';
  const model = (paint) => `<model unit="millimeter" xmlns="${CORE}"><resources><object id="1" type="model">`
    + meshXML(cube, (i) => i % 3 ? ` paint_color="${paint}"` : '') + '</object></resources></model>';
  const obj = (id, slot) => `<object id="${id}"><metadata key="name" value="Part ${sameName ? 10 : id}"/>`
    + `<metadata key="extruder" value="${slot}"/><metadata key="enable_support" value="1"/>`
    + `<part id="1" subtype="${negative && id === 10 ? 'negative_part' : 'normal_part'}">`
    + '<metadata key="name" value="painted body"/><metadata key="enable_support" value="1"/></part>'
    + (id === 10 ? cutters.map((c, i) => `<part id="${i + 2}" subtype="${c.subtype ?? 'negative_part'}"><metadata key="name" value="cutter ${i}"/>`
      + '<metadata key="matrix" value="original cutter metadata"/></part>').join('') : '') + '</object>';
  const instance = (id, n) => `<model_instance><metadata key="object_id" value="${id}"/><metadata key="instance_id" value="${duplicate && n === 2 ? 1 : 0}"/>`
    + '<metadata key="identify_id" value="99"/></model_instance>';
  const plate = (n, instances) => `<plate><metadata key="plater_id" value="${plateIDs[n - 1]}"/><metadata key="locked" value="true"/>`
    + (plateSequence && n === 1 ? `<metadata key="print_sequence" value="${plateSequence}"/>` : '')
    + `<metadata key="gcode_file" value="Metadata/plate_${n}.gcode"/>`
    + `<metadata key="thumbnail_file" value="Metadata/plate_${n}.png"/>`
    + instances + '</plate>';
  const second = instance(duplicate ? 10 : 20, 2);
  const files = [
    { name: ROOT, data: `<model xmlns="${CORE}" xmlns:p="${PROD}" unit="millimeter" requiredextensions="p">`
      + `<metadata name="Application">${app}</metadata><resources>`
      + resource(10, escapeXML(body)) + resource(20, 'b') + '</resources><build>'
      + `<item objectid="10" printable="1" transform="${mirror ? -1 : 1} 0 0 0 ${q} ${s} 0 ${-s} ${q} 30 40 0"/>`
      + `<item objectid="${duplicate ? 10 : 20}" printable="${printable ? 1 : 0}" transform="1 0 0 0 ${q} ${s} 0 ${-s} ${q} 400 50 0"/>`
      + '</build></model>' },
    { name: CONFIG, data: `<config>${obj(10, 1)}${obj(20, 2)}`
      + plate(1, instance(10, 1) + (together ? second : '')) + plate(2, together ? '' : second)
      + emptyPlates.map((id) => `<plate><metadata key="plater_id" value="${id}"/></plate>`).join('') + '<assemble/></config>' },
    { name: SETTINGS, data: JSON.stringify({ layer_height: layer, initial_layer_print_height: '0.3', nozzle_diameter: nozzle,
      wall_filament: '0', sparse_infill_filament: '0', solid_infill_filament: '0',
      filament_colour: ['#FFFFFF', '#123456'], filament_type: ['PETG', 'PETG'], enable_support: '1', print_sequence: sequence,
      ...savedSettings }) },
    { name: `3D/Objects/${body}.model`, data: model('4') },
    { name: '3D/Objects/b.model', data: model('8') },
    { name: '_rels/.rels', data: `<Relationships xmlns="${RELS}"><Relationship Id="root" Target="/${ROOT}" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>` },
    { name: '3D/_rels/3dmodel.model.rels', data: `<Relationships xmlns="${RELS}"><Relationship Id="a" Target="/3D/Objects/${escapeXML(body)}.model" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>`
      + cutters.map((c, i) => c.positions == null ? '' : `<Relationship Id="cutter${i}" Target="/3D/Objects/cutter${i}.model" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>`).join('')
      + '</Relationships>' },
    { name: '[Content_Types].xml', data: '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/Metadata/plate_1.gcode" ContentType="text/x.gcode"/></Types>' },
    { name: 'Metadata/plate_1.gcode', data: 'obsolete toolpath 1' },
    { name: 'Metadata/plate_2.gcode', data: 'obsolete toolpath 2' },
    { name: 'Metadata/plate_1.png', data: new Uint8Array([1, 3, 5]) },
    { name: 'Metadata/plate_2.png', data: new Uint8Array([2, 4, 6]) },
    { name: 'Metadata/custom_gcode_per_layer.xml', data: '<custom_gcodes><code type="pause" print_z="5"/></custom_gcodes>' },
    { name: 'Metadata/slice_info.config', data: '<config/>' },
    { name: 'Auxiliaries/私有.bin', data: new Uint8Array([0, 255, 1, 128]) },
  ];
  cutters.forEach((c, i) => {
    if (c.positions != null) files.push({ name: `3D/Objects/cutter${i}.model`,
      data: `<model unit="millimeter" xmlns="${CORE}"><resources><object id="${i + 2}" type="${c.objectType ?? 'model'}">`
        + meshXML(triples(c.positions)) + '</object></resources></model>' });
  });
  // variable: the object_id a profile line names, by object order (1 = the first object)
  if (variable) files.push({ name: 'Metadata/layer_heights_profile.txt', data: `object_id=${variable}|0;0.2;5;0.1;20;0.1;\n` });
  return compressed(files);
}

async function cli(source, flags = [], additional = {}, overrides = {}) {
  const fs = new Map([['part.3mf', source], ...Object.entries(additional)]), out = [], err = [];
  const io = { read: async (p) => fs.get(p), write: async (p, b) => fs.set(p, b),
    out: (s) => out.push(s), err: (s) => err.push(s),
    checkProjectOutput: async (input, output, overwrite) => {
      if (input === output || fs.has(output) && !overwrite) throw new Error('unsafe output');
    },
    writeProject: async (_input, output, b) => { fs.set(output, b); } };
  const code = await run(['part.3mf', '--preserve-project', '--json', ...flags], { ...io, ...overrides });
  return { code, fs, out, err, result: out.length ? JSON.parse(out[0]) : null };
}

const turnSaved = { bridge_angle: '90', initial_layer_print_height: '0.4', line_width: '0.82', support_object_xy_distance: '0.35', raft_layers: '0' };
const turnFlags = ['--turn-fins', '--gap', '0.3', '--pad-style', 'off', '--coverage', '50'];
const turnFixture = async (extra = {}) => ({ positions: await roofBody(), upright: true, layer: '0.4', nozzle: ['0.8'], savedSettings: turnSaved, ...extra });

Deno.test('project turning: opt-in replaces the selected upper wall and preserves original compressed members', async () => {
  const source = await fixture(await turnFixture({ savedSettings: { ...turnSaved, support_bottom_z_distance: '0.2' } })), original = new ProjectZip(source);
  const enabled = await cli(source, [...turnFlags, '--object', '1']);
  const disabled = await cli(source, [...turnFlags, '--object', '1', '--no-turn-fins']);
  const plain = await cli(source, [...turnFlags.slice(1), '--object', '1']);
  for (const r of [enabled, disabled, plain]) assert(r.code === 0, r.err.join('\n'));
  assert(enabled.result.objects[0].stats.turnedFins === 1, JSON.stringify(enabled.result));
  for (const r of [enabled, disabled, plain]) {
    const o = r.result.objects[0];
    assert(o.stats.supportCheck === 'complete' && o.diagnostics.support.status === 'complete', 'turning lost the diagnostic report');
    assert(o.diagnostics.support.context.nozzle === 0.8 && o.diagnostics.support.context.lineWidth === 0.82,
      'turning diagnostics lost the saved extrusion settings');
    assert(JSON.stringify(r.result.objectResults[0].diagnostics) === JSON.stringify(o.diagnostics), 'object report lost diagnostics');
  }
  assert(!('turnedFins' in disabled.result.objects[0].stats), 'default statistics changed');
  const outputs = [enabled, disabled, plain].map((r) => new ProjectZip(r.fs.get('part-fins-project.3mf')));
  const normalize = (s) => s.replace(/p:UUID="[^"]*"/g, 'p:UUID="same"');
  assert(normalize(await outputs[1].text(SUPPORTS)) === normalize(await outputs[2].text(SUPPORTS)), 'disabled output changed');
  assert(normalize(await outputs[0].text(SUPPORTS)) !== normalize(await outputs[1].text(SUPPORTS)), 'turn did not reach export');
  for (const name of ['3D/Objects/a.model', '3D/Objects/b.model', SETTINGS]) {
    const a = original.entries.get(name), b = outputs[0].entries.get(name);
    equal(original.bytes.slice(a.offset, a.end), outputs[0].bytes.slice(b.offset, b.end), `compressed member changed: ${name}`);
  }
  assert(enabled.result.objectResults[0].warnings.some((s) => s.includes('turned')), 'turn not reported');
});

Deno.test('project turning: incompatible settings warn and retain ordinary selected fins', async () => {
  for (
    const patch of [
      { savedSettings: { ...turnSaved, line_width: '0' } },
      { savedSettings: { ...turnSaved, raft_layers: '1' } },
      { sequence: 'by object' },
      { savedSettings: { ...turnSaved, line_width: ['0.82', '0.9'] } },
      { flags: ['--nozzle', '0.4'] },
      { flags: ['--tine-dir', 'vertical'] },
    ]
  ) {
    const source = await fixture(await turnFixture(patch));
    const extra = patch.flags ?? [];
    for (const selection of [[], ['--object', '1']]) {
      const on = await cli(source, [...turnFlags, ...selection, ...extra]),
        off = await cli(source, [
          ...turnFlags,
          ...selection,
          ...extra,
          '--no-turn-fins',
        ]);
      assert(on.code === 0 && off.code === 0, on.err.join('\n'));
      assert(
        on.result.objectResults.some((r) =>
          r.warnings.some((s) => s.includes('normal straight fins'))
        ),
        JSON.stringify(on.result),
      );
      const normalize = (s) => s.replace(/p:UUID="[^"]*"/g, 'p:UUID="same"');
      assert(
        normalize(
          await new ProjectZip(on.fs.get('part-fins-project.3mf')).text(
            SUPPORTS,
          ),
        ) ===
          normalize(
            await new ProjectZip(off.fs.get('part-fins-project.3mf')).text(
              SUPPORTS,
            ),
          ),
        'fallback changed ordinary fins',
      );
    }
  }
  const source = await fixture(await turnFixture({ variable: 1 }));
  const explicit = await cli(source, [
    ...turnFlags,
    '--object',
    '1',
    '--layer-height',
    '0.4',
  ]);
  assert(
    explicit.code === 0 && explicit.result.objectResults[0].warnings.some((s) =>
      s.includes('fixed layer')
    ),
    explicit.err.join('\n'),
  );
  // Ordinary source incompatibility still fails if no fixed generation height
  // was supplied. Turning fallback must not hide that unrelated error.
  const checked = await cli(source, [...turnFlags, '--check']);
  assert(checked.code === 1 && checked.fs.size === 1);
  const valid = await cli(await fixture(await turnFixture()), [
    ...turnFlags,
    '--check',
  ]);
  assert(
    valid.code === 0 && valid.fs.size === 1 &&
      valid.result.objectResults.every((r) =>
        r.warnings.some((s) => s.includes('final slicing'))
      ),
  );
  const listed = await cli(await fixture(), ['--turn-fins', '--list-objects']);
  assert(listed.code === 0 && listed.fs.size === 1);
});

Deno.test('project turning: transformed negative assemblies and unselected neighbors are checked', async () => {
  for (const mirror of [false, true]) {
    const source = await fixture(await turnFixture({ mirror, together: true,
      cutters: [{ positions: block(-1, 1, -1, 1, 1, 3) }] }));
    const r = await cli(source, [...turnFlags, '--object', '1']);
    assert(writtenUnprintable(r) && r.result.objects[0].stats.turnedFins === 1, r.err.join('\n'));
    const zip = new ProjectZip(source), result = new ProjectZip(r.fs.get('part-fins-project.3mf'));
    equal(await zip.read('3D/Objects/cutter0.model'), await result.read('3D/Objects/cutter0.model'), 'cutter changed');
    const colliding = new Uint8Array(await (await zip.patch(new Map([[ROOT,
      (await zip.text(ROOT)).replace('1 0 0 0 1 0 0 0 1 400 50 0', '1 0 0 0 1 0 0 0 1 30 40 0')]]))).arrayBuffer());
    const blocked = await cli(colliding, [...turnFlags, '--object', '1']);
    assert(writtenUnprintable(blocked) && blocked.result.objects[0].stats.turnedFins === 0
      && blocked.result.objectResults[0].warnings.some((s) => s.includes('another plate object')), 'unselected collision ignored');
  }
});

Deno.test('project turning: clear neighboring bodies do not imply clear generated supports', async () => {
  const body = await roofBody(.5, .8, false), zip = new ProjectZip(await fixture(await turnFixture({ positions: body, together: true })));
  const larger = Float64Array.from(body, (v, i) => v * (i % 3 === 1 ? 1 : 1.5));
  const source = new Uint8Array(await (await zip.patch(new Map([
    [ROOT, (await zip.text(ROOT)).replace('1 0 0 0 1 0 0 0 1 400 50 0', '1 0 0 0 1 0 0 0 1 30 40 0')],
    ['3D/Objects/b.model', (await zip.text('3D/Objects/b.model')).replace(/<mesh>[\s\S]*?<\/mesh>/, meshXML(triples(larger)))],
  ]))).arrayBuffer());
  const alone = await cli(source, [...turnFlags, '--object', '1']);
  assert(alone.code === 0 && alone.result.objects[0].stats.turnedFins === 1, alone.err.join('\n'));
  const both = await cli(source, turnFlags);
  assert(both.code === 0 && both.result.objects[0].stats.turnedFins === 0
    && both.result.objectResults[0].warnings.some((s) => s.includes('neighboring generated supports')), both.err.join('\n'));
});

Deno.test('project turning resume: interruption and failed final writes retain complete turns and warnings', async () => diskProject(async ({ dir, call }) => {
  const flags = [...turnFlags, '--resume'];
  const interrupted = await call(flags, (c) => ({ ...c, load: (n) => { if (n === 2) throw Error('interrupt'); return c.load(n); } }));
  assert(interrupted.code === 1 && interrupted.saved.join() === '1', 'incomplete object cached');
  const failWrite = () => { throw Error('output unavailable'); };
  const failed = await call(flags, (c) => c, failWrite);
  assert(failed.code === 1 && failed.hits.join() === '1' && failed.saved.join() === '2', 'resume recomputed completed turn');
  const resumed = await call([...flags, '-o', `${dir}/resumed.3mf`]);
  const fresh = await call([...turnFlags, '-o', `${dir}/fresh.3mf`]);
  assert(resumed.code === 0 && resumed.hits.join() === '1,2' && !resumed.saved.length && fresh.code === 0, resumed.err.join('\n'));
  assert(resumed.result.objects.every((o) => o.stats.turnedFins === 1), 'fixture did not turn both objects');
  assert(resumed.result.objects.every((o) => o.stats.supportCheck === 'complete'
    && o.diagnostics.support.status === 'complete'), 'resume lost turning diagnostics');
  assert(JSON.stringify(resumed.result.objects) === JSON.stringify(fresh.result.objects), 'stats changed on resume');
  assert(JSON.stringify(resumed.result.objectResults) === JSON.stringify(fresh.result.objectResults), 'warnings changed on resume');
  const a = new ProjectZip(await Deno.readFile(`${dir}/resumed.3mf`)), b = new ProjectZip(await Deno.readFile(`${dir}/fresh.3mf`));
  assert(normalizedXML(await a.text(SUPPORTS)) === normalizedXML(await b.text(SUPPORTS)), 'resumed geometry changed');
}, await turnFixture({ together: true, savedSettings: { ...turnSaved, support_bottom_z_distance: '0.2' } })));

Deno.test('project turning resume: changing activation or angle invalidates old turns', async () => diskProject(async ({ call }) => {
  const failWrite = () => { throw Error('output unavailable'); };
  const flags = [...turnFlags, '--resume'];
  const initial = await call(flags, (c) => c, failWrite);
  assert(initial.code === 1 && initial.saved.join() === '1,2', 'turn checkpoints missing');
  const changed = await call([...flags, '--turn-angle', '90'], (c) => c, failWrite);
  assert(changed.code === 1 && !changed.hits.length && changed.saved.join() === '1,2', 'angle reused stale turns');
  const disabled = await call([...flags, '--no-turn-fins']);
  assert(disabled.code === 0 && !disabled.hits.length && disabled.saved.join() === '1,2', 'disabled mode reused turns');
}, await turnFixture()));

Deno.test('project diagnostics: saved slicing context survives overrides without editing source settings', async () => {
  const zip = new ProjectZip(await fixture());
  const settings = { ...JSON.parse(await zip.text(SETTINGS)), nozzle_diameter: ['0.8'], layer_height: '0.4',
    initial_layer_print_height: '0.3', line_width: '0.82', initial_layer_line_width: '0.9', support_bottom_z_distance: '0.2' };
  const source = new Uint8Array(await (await zip.patch(new Map([[SETTINGS, JSON.stringify(settings)]]))).arrayBuffer());
  const r = await cli(source, ['--object', '1', '--nozzle', '0.4', '--layer-height', '0.2']);
  assert(r.code === 0, r.err.join('\n'));
  const o = r.result.objects[0], c = o.diagnostics.support.context;
  assert(o.nozzle === 0.4 && o.layerHeight === 0.2, 'generation override changed');
  assert(c.nozzle === 0.8 && c.layerHeight === 0.4 && c.firstLayerHeight === 0.3, 'diagnostics used generation overrides');
  assert(c.lineWidth === 0.82 && c.firstLayerWidth === 0.9);
  assert(c.plateZ === o.diagnostics.offset.z, 'saved plate did not follow coordinate conversion');
  const saved = new ProjectZip(r.fs.get(r.result.output));
  assert(await saved.text(SETTINGS) === JSON.stringify(settings), 'diagnostics changed project settings');
  for (const name of ['3D/Objects/a.model', '3D/Objects/b.model']) assert(await saved.text(name) === await zip.text(name));
});

Deno.test('project: an empty nested cutter cannot hide beside a valid leaf in the same component', async () => {
  const original = await fixture({ upright: true, cutters: [{ positions: block(4, 8, 4, 8, -1, 21) }] });
  const zip = new ProjectZip(original), path = '3D/Objects/cutter0.model';
  const xml = await zip.text(path), tree = xmlTree(xml);
  const cutter = child(child(tree, 'resources'), 'object'), mesh = child(cutter, 'mesh');
  const nested = '<object id="2"><components><component objectid="30"/><component objectid="31"/></components></object>'
    + `<object id="30">${xml.slice(mesh.start, mesh.end)}</object>`
    + '<object id="31"><mesh><vertices/><triangles/></mesh></object>';
  const source = new Uint8Array(await (await zip.patch(new Map([[path, bytes(editXML(xml, [[cutter.start, cutter.end, nested]]))]]))).arrayBuffer());
  const checked = await cli(source, ['--check', '--object', '1']);
  assert(checked.code !== 0 && checked.fs.size === 1, 'incomplete nested cutter accepted');
  assert(JSON.stringify(checked.result).includes('empty cutter geometry'), 'missing nested geometry was not explained');
});

Deno.test('project: Separate walls reaches selected geometry and preserves the other model and settings', async () => {
  const source = await fixture({ positions: readSTL(Deno.readFileSync(`${MODELS}sphere.stl`)) });
  const args = ['--mode', 'full', '--object', '1'];
  const plain = await cli(source, args), off = await cli(source, [...args, '--separate-walls', 'off']);
  const on = await cli(source, [...args, '--separate-walls', 'on']);
  const supports = [];
  const original = new ProjectZip(source);
  for (const r of [plain, off, on]) {
    assert(r.code === 0 && r.result.objects.length === 1 && r.result.objects[0].number === 1, r.err.join('\n'));
    const zip = new ProjectZip(r.fs.get('part-fins-project.3mf'));
    supports.push((await zip.text(SUPPORTS)).replace(/p:UUID="[^"]*"/g, 'p:UUID="same"'));
    for (const name of ['3D/Objects/a.model', '3D/Objects/b.model', SETTINGS]) {
      equal(await zip.read(name), await original.read(name), `source changed: ${name}`);
    }
    const unselected = (xml) => children(xmlTree(xml), 'object').find((o) => o.attrs.id === '20');
    assert(JSON.stringify(metadata(unselected(await zip.text(CONFIG))))
      === JSON.stringify(metadata(unselected(await original.text(CONFIG)))), 'unselected settings changed');
  }
  assert(supports[0] === supports[1], 'off is not Auto for FDM tines');
  assert(supports[0] !== supports[2], 'separation not forwarded in project mode');
});

Deno.test('project: bottom settings reach selected supports without editing source or unselected parts', async () => {
  const positions = new Float32Array([...block(-20, 20, -5, 5, 0, 5), ...block(-20, 20, -5, 5, 15, 17)]);
  const source = await fixture({positions, upright: true}), original = new ProjectZip(source), meshes = [];
  for (const flags of [[], ['--bottom-gap', '0.4'], ['--bottom-anchors'], ['--no-bottom-anchors']]) {
    const r = await cli(source, ['--object', '1', ...flags]);
    assert(r.code === 0, r.err.join('\n'));
    const zip = new ProjectZip(r.fs.get('part-fins-project.3mf'));
    meshes.push((await zip.text(SUPPORTS)).replace(/p:UUID="[^"]*"/g, 'p:UUID="same"'));
    for (const name of ['3D/Objects/a.model', '3D/Objects/b.model', SETTINGS]) {
      equal(await zip.read(name), await original.read(name), `${name} changed`);
    }
    assert(r.result.objects.length === 1 && r.result.objects[0].number === 1, 'selection changed');
  }
  assert(meshes[0] !== meshes[1] && meshes[0] !== meshes[2], 'settings did not reach preserved-project generation');
  assert(meshes[0] === meshes[3], 'explicit false differs from the default');
});

Deno.test('project nozzle: saved diameter equals an explicit run, is reported and never edits printer settings', async () => {
  const source = await fixture({ nozzle: ['0.80', 0.8], steep: true });
  const automatic = await cli(source), explicit = await cli(source, ['--nozzle', '0.8']);
  const narrow = await cli(source, ['--nozzle', '0.4']);
  for (const r of [automatic, explicit, narrow]) assert(r.code === 0, r.err.join('\n'));
  const a = new ProjectZip(automatic.fs.get('part-fins-project.3mf'));
  const b = new ProjectZip(explicit.fs.get('part-fins-project.3mf'));
  const c = new ProjectZip(narrow.fs.get('part-fins-project.3mf'));
  const normalize = (s) => s.replace(/p:UUID="[^"]*"/g, 'p:UUID="same"');
  assert(normalize(await a.text(SUPPORTS)) === normalize(await b.text(SUPPORTS)), 'auto diameter not forwarded');
  assert(normalize(await a.text(SUPPORTS)) !== normalize(await c.text(SUPPORTS)), 'override not forwarded');
  for (const zip of [a, b, c]) equal(await zip.read(SETTINGS), await new ProjectZip(source).read(SETTINGS), 'printer settings changed');
  const marker = JSON.parse(await a.text('Metadata/support_fins_project.json'));
  for (const objects of [automatic.result.objects, automatic.result.objectResults, marker.objects]) {
    assert(objects.every((o) => o.nozzle === 0.8 && o.nozzleSource === 'project'), 'diameter/source missing');
  }
  assert(narrow.result.objectResults.every((o) => o.nozzle === 0.4 && o.nozzleSource === 'override'
    && o.warnings.some((s) => s.includes('saved printer settings are unchanged'))), 'override not explained');
  assert(automatic.err.some((s) => s.includes('nozzle 0.8 mm (project)')), 'progress omits diameter');
  const checked = await cli(source, ['--check']);
  assert(checked.code === 0 && checked.fs.size === 1
    && checked.result.objectResults.every((o) => o.nozzle === 0.8 && o.nozzleSource === 'project'), 'check differs from generation');
  assert(checked.result.report.includes('nozzle 0.8 mm (project)'), 'human report omits diameter');
});

Deno.test('project nozzle: ambiguous/missing settings build at 0.4 with a warning, like before the setting', async () => {
  const plain = await cli(await fixture({ steep: true }));
  for (const nozzle of [null, [], ['0.4', '0.8'], ['0.4', 'bad']]) {
    const source = await fixture({ nozzle, steep: true });
    const checked = await cli(source, ['--check']);
    assert(checked.code === 0 && checked.fs.size === 1 && checked.result.summary.incompatible === 0, 'check refused a defaulted nozzle');
    assert(checked.result.objectResults.every((o) => o.nozzle === 0.4 && o.nozzleSource === 'default'
      && o.warnings.some((w) => w.includes('--nozzle'))), 'check lacks the default and its remedy');
    const r = await cli(source);
    assert(r.code === 0, r.err.join('\n'));
    assert(r.result.objects.every((o) => o.nozzle === 0.4 && o.nozzleSource === 'default'), 'not built at 0.4');
    const a = new ProjectZip(r.fs.get('part-fins-project.3mf')), b = new ProjectZip(plain.fs.get('part-fins-project.3mf'));
    const normalize = (t) => t.replace(/p:UUID="[^"]*"/g, 'p:UUID="same"');
    assert(normalize(await a.text(SUPPORTS)) === normalize(await b.text(SUPPORTS)), 'defaulted fins differ from a 0.4 project');
    const fixed = await cli(source, ['--nozzle', '0.8', '--object', '2', '--fin-extruder', '1']);
    assert(fixed.code === 0 && fixed.result.objects.length === 1 && fixed.result.objects[0].nozzle === 0.8, 'explicit override failed');
  }
});

Deno.test('project: preserve compressed painted meshes/settings, plates and source; add aligned supports', async () => {
  const source = await fixture(), before = source.slice(), r = await cli(source);
  assert(r.code === 0, r.err.join('\n'));
  equal(source, before, 'source bytes changed');
  const old = new ProjectZip(source), output = r.fs.get('part-fins-project.3mf'), zip = new ProjectZip(output);
  for (const name of ['3D/Objects/a.model', '3D/Objects/b.model', SETTINGS,
    'Metadata/custom_gcode_per_layer.xml', 'Auxiliaries/私有.bin']) {
    const a = old.entries.get(name), b = zip.entries.get(name);
    equal(zip.bytes.slice(b.offset, b.end), old.bytes.slice(a.offset, a.end), `compressed entry changed: ${name}`);
  }
  equal(zip.comment, old.comment, 'archive comment');
  const root = xmlTree(await zip.text(ROOT)), originalRoot = xmlTree(await old.text(ROOT));
  const items = child(root, 'build').children, originalItems = child(originalRoot, 'build').children;
  assert(JSON.stringify(items.slice(0, 2).map((n) => n.attrs)) === JSON.stringify(originalItems.map((n) => n.attrs)), 'build items moved');
  // The fins are their own objects, appended after the originals with the same pose.
  const ids = r.result.objects.map((o) => o.supportObject);
  assert(items.length === 4 && items.slice(2).every((n, i) => n.attrs.objectid === ids[i]
    && n.attrs.transform === originalItems[i].attrs.transform), 'supports not their own objects in register');
  const cfg = xmlTree(await zip.text(CONFIG)), originalCfg = xmlTree(await old.text(CONFIG));
  const membership = (c) => children(c, 'plate').map((p) => [metadata(p).plater_id,
    metadata(p).locked, children(p, 'model_instance').map(metadata)]);
  const plates = membership(cfg), originalPlates = membership(originalCfg);
  plates.forEach(([id, locked, instances], i) => {
    assert(JSON.stringify([id, locked, instances.slice(0, -1)]) === JSON.stringify(originalPlates[i]), 'plate membership changed');
    assert(instances.at(-1).object_id === ids[i] && instances.at(-1).identify_id !== '99', 'supports not on their part\'s plate');
  });
  const supportCfg = children(cfg, 'object').filter((o) => ids.includes(o.attrs.id));
  assert(supportCfg.length === 2 && supportCfg.every((o) => metadata(o).enable_support === '0'), 'supports object supported by the slicer');
  assert(r.result.objects.map((o) => o.filament).join() === '1,2', 'base filament not inherited');
  assert(r.result.objects.every((o) => o.layerHeight === 0.16 && o.triangles > 0), 'regular height or fins missing');
  assert(r.err.some((s) => s.includes('native slicer supports remain enabled')), 'no native support warning');
  assert(children(cfg, 'object').filter((o) => !ids.includes(o.attrs.id)).every((o) => metadata(o).enable_support === '1'), 'native supports changed');
  assert(!zip.entries.has('Metadata/plate_1.gcode') && !zip.entries.has('Metadata/slice_info.config')
    && !zip.entries.has('Metadata/plate_1.png'), 'stale slice artifacts retained');
  assert(!(await zip.text('[Content_Types].xml')).includes('/Metadata/plate_1.gcode'), 'dangling content-type override');
  const objects = (await readThreeMF(output)).objects;
  const members = new Map(await Promise.all([...old.entries.keys()].map(async (n) => [n, await old.read(n)])));
  for (let i = 0; i < 2; i++) {
    const original = readThreeMFParts(members, { buildIndex: i, doublePrecision: true, outwardWinding: true }).objects[0];
    const direct = computeFins(original.positions, optionsFromDialog({ layerHeight: 0.16 }));
    assert(objects[i].positions.length === original.positions.length, 'fins inside the part object');
    const fin = objects[i + 2].positions;
    assert(fin.length === direct.triangles.length, 'support triangle count differs');
    const offset = [direct.offset.x, direct.offset.y, direct.offset.z];
    for (let j = 0; j < fin.length; j++) assertClose(fin[j], direct.triangles[j] - offset[j % 3], 4e-5, `object ${i} support coordinate ${j}`);
    assert(objects[i].colors.paint.filter(Boolean).length === original.colors.paint.filter(Boolean).length, 'paint lost or copied onto fins');
  }
});

Deno.test('project: selection retains unselected objects; override only selected native supports and filament', async () => {
  const source = await fixture(), r = await cli(source, ['--object', '2', '--fin-extruder', '1', '--disable-native-supports']);
  assert(r.code === 0, r.err.join('\n'));
  assert(r.result.objects.length === 1 && r.result.objects[0].number === 2 && r.result.objects[0].filament === 1, 'selection/slot');
  const cfg = xmlTree(await new ProjectZip(r.fs.get(r.result.output)).text(CONFIG));
  const [a, b, fins] = children(cfg, 'object');
  assert(children(a, 'part').length === 1 && children(b, 'part').length === 1, 'fins inside a part object');
  assert(fins.attrs.id === r.result.objects[0].supportObject && metadata(fins).extruder === '1', 'wrong object got fins');
  assert(metadata(a).enable_support === '1' && metadata(b).enable_support === '0', 'wrong native support override');
  assert(metadata(child(b, 'part')).enable_support === '0', 'part-level native support stayed enabled');
  assert(!r.err.some((s) => s.includes('remain enabled')), 'misleading support warning');
});

Deno.test('project: a part file named after its object (OrcaSlicer), with & and an apostrophe, gets its fins', async () => {
  const plain = await cli(await fixture(), ['--object', '1']);
  const r = await cli(await fixture({ body: "Bob's nut & bolt_1" }), ['--object', '1']);
  assert(r.code === 0, r.err.join('\n'));
  const [a, b] = [plain, r].map((x) => x.result.objects[0].triangles);
  assert(b > 0 && b === a, `${b} support triangles, ${a} without the name`);
});

Deno.test('project: list build ordinals/resource IDs without generating; skip nonprintable objects', async () => {
  const source = await fixture({ printable: false }), listing = await cli(source, ['--list-objects']);
  assert(listing.code === 0 && listing.fs.size === 1 && listing.result.output === null, 'listing wrote a file');
  assert(listing.result.objects[1].number === 2 && listing.result.objects[1].id === '20'
    && !listing.result.objects[1].printable, 'listing identity');
  const r = await cli(source);
  assert(r.code === 0 && r.result.objects.length === 1, r.err.join('\n'));
  const bad = await cli(source, ['--object', '2']);
  assert(bad.code === 1 && bad.fs.size === 1, 'nonprintable selection succeeded');
});

Deno.test('project: repeated object selectors select several without duplicates', async () => {
  const r = await cli(await fixture(), ['--object', 'Part 20', '--object', '1', '--object', '1']);
  assert(r.code === 0 && r.result.objects.map((o) => o.number).join() === '1,2', r.err.join('\n'));
});

Deno.test('project: plate summaries include nonprintable and empty plates without reading meshes or writing', async () => {
  const zip = new ProjectZip(await fixture({ plateIDs: [2, 5], printable: false, emptyPlates: [9], layer: '' }));
  const source = new Uint8Array(await (await zip.patch(new Map([['3D/Objects/a.model', 'invalid mesh XML']]))).arrayBuffer());
  const summaries = [{ id: '2', objects: 1, printableObjects: 1 },
    { id: '5', objects: 1, printableObjects: 0 }, { id: '9', objects: 0, printableObjects: 0 }];
  for (const flag of ['--list-objects', '--list-plates']) {
    const r = await cli(source, [flag], {}, { checkProjectOutput: undefined, writeProject: undefined });
    assert(r.code === 0 && r.fs.size === 1 && r.result.output === null, r.err.join('\n'));
    assert(JSON.stringify(r.result.plates) === JSON.stringify(summaries), 'plate counts or IDs');
    assert(r.result.report.startsWith('Plate 2: 1 objects, 1 printable\nPlate 5: 1 objects, 0 printable\nPlate 9: 0 objects, 0 printable'), 'human summary');
    if (flag === '--list-objects') {
      assert(r.result.objects[1].number === 2 && r.result.objects[1].plate === '5' && !r.result.objects[1].printable, 'existing object identity');
      assert(r.result.report.includes('\n2: Part 20 (resource 20, plate 5, not printable)'), 'object list missing');
    } else assert(!('objects' in r.result), 'plate listing includes individual objects');
  }
  const out = [], err = [];
  const code = await run(['part.3mf', '--preserve-project', '--list-plates'], {
    read: async () => source, out: (s) => out.push(s), err: (s) => err.push(s),
  });
  assert(code === 0 && out[0].includes('Plate 9: 0 objects, 0 printable') && !err.length, 'text listing needs a writer');
});

Deno.test('project: both listings filter plates, deduplicate IDs and retain global object numbers', async () => {
  const source = await fixture({ plateIDs: [2, 5], emptyPlates: [9] });
  for (const flag of ['--list-objects', '--list-plates']) {
    const r = await cli(source, [flag, '--plate=9', '--plate', '5', '--plate', '5']);
    assert(r.code === 0 && r.fs.size === 1, r.err.join('\n'));
    assert(r.result.plates.map((p) => p.id).join() === '5,9', 'listing order/filter');
    if (flag === '--list-objects') assert(r.result.objects.length === 1 && r.result.objects[0].number === 2, 'renumbered object');
    const empty = await cli(source, [flag, '--plate', '9']);
    assert(empty.code === 0 && empty.result.plates[0].objects === 0 && !empty.result.objects?.length, 'empty plate listing refused');
  }
});

Deno.test('project: plate selection preserves unselected meshes, poses, membership and native supports', async () => {
  const source = await fixture({ plateIDs: [2, 5] }), before = source.slice();
  const r = await cli(source, ['--plate', '5', '--disable-native-supports']);
  assert(r.code === 0 && r.result.objects.length === 1 && r.result.objects[0].number === 2
    && r.result.objects[0].plate === '5' && r.result.objects[0].triangles > 0, r.err.join('\n'));
  equal(source, before, 'input changed');
  const old = new ProjectZip(source), zip = new ProjectZip(r.fs.get(r.result.output));
  for (const name of ['3D/Objects/a.model', '3D/Objects/b.model', SETTINGS, 'Auxiliaries/私有.bin']) {
    const a = old.entries.get(name), b = zip.entries.get(name);
    equal(zip.bytes.slice(b.offset, b.end), old.bytes.slice(a.offset, a.end), `changed compressed ${name}`);
  }
  const originalRoot = xmlTree(await old.text(ROOT)), root = xmlTree(await zip.text(ROOT));
  const originalItems = children(child(originalRoot, 'build'), 'item'), items = children(child(root, 'build'), 'item');
  assert(items.length === 3 && JSON.stringify(items.slice(0, 2).map((o) => o.attrs))
    === JSON.stringify(originalItems.map((o) => o.attrs)), 'original poses/build changed');
  assert(items[2].attrs.transform === originalItems[1].attrs.transform, 'supports on wrong pose');
  const config = xmlTree(await zip.text(CONFIG)), originalConfig = xmlTree(await old.text(CONFIG));
  assert(metadata(children(config, 'object')[0]).enable_support === '1'
    && metadata(children(config, 'object')[1]).enable_support === '0', 'unselected settings changed');
  const plates = children(config, 'plate'), originalPlates = children(originalConfig, 'plate');
  assert(JSON.stringify(children(plates[0], 'model_instance').map(metadata))
    === JSON.stringify(children(originalPlates[0], 'model_instance').map(metadata)), 'unselected plate membership changed');
  assert(children(plates[1], 'model_instance').length === 2
    && metadata(children(plates[1], 'model_instance')[1]).object_id === r.result.objects[0].supportObject, 'supports on wrong plate');
});

Deno.test('project: repeatable plate IDs process each object once in original build order', async () => {
  const r = await cli(await fixture({ plateIDs: [2, 5] }), ['--plate', '5', '--plate=2', '--plate', '5']);
  assert(r.code === 0 && r.result.objects.map((o) => o.number).join() === '1,2', r.err.join('\n'));
});

Deno.test('project: plate-scoped object numbers and names do not select outside the plates', async () => {
  const source = await fixture({ plateIDs: [2, 5], sameName: true });
  for (const selector of ['2', 'Part 10']) {
    const r = await cli(source, ['--plate', '5', '--object', selector]);
    assert(r.code === 0 && r.result.objects.map((o) => o.number).join() === '2', r.err.join('\n'));
  }
  for (const flags of [['--plate', '5', '--object', '1'],
    ['--plate', '2', '--plate', '5', '--object', 'Part 10']]) {
    const r = await cli(source, flags);
    assert(r.code === 1 && r.fs.size === 1 && r.err.some((s) => /missing|ambiguous/.test(s)), 'invalid object selection wrote output');
  }
  const nonprintable = await cli(await fixture({ printable: false, together: true }), ['--plate', '1', '--object', '2']);
  assert(nonprintable.code === 1 && nonprintable.fs.size === 1 && nonprintable.err.some((s) => s.includes('not printable')), 'nonprintable object selected');
});

Deno.test('project: missing or empty requested plates fail before generation even alongside a valid plate', async () => {
  const source = await fixture({ plateIDs: [2, 5], printable: false, emptyPlates: [9] });
  const sentinel = bytes('existing output');
  for (const [id, message] of [['1', 'is missing'], ['5', 'has no printable objects'], ['9', 'has no printable objects']]) {
    const r = await cli(source, ['--plate', '2', '--plate', id, '--object', '1', '--overwrite'],
      { 'part-fins-project.3mf': sentinel });
    assert(r.code === 1 && r.fs.size === 2 && r.err.length === 1, 'selection error reached generation');
    assert(JSON.parse(r.err[0]).error.includes(`plate "${id}" ${message}`), r.err.join('\n'));
    equal(r.fs.get('part-fins-project.3mf'), sentinel, 'replaced output on selection error');
  }
  for (const flag of ['--list-objects', '--list-plates']) {
    const r = await cli(source, [flag, '--plate', '1']);
    assert(r.code === 1 && r.fs.size === 1 && r.err.some((s) => s.includes('missing')), 'listing accepted ordinal as plate ID');
  }
});

Deno.test('project: plate-only selection skips unsupported objects but explicit objects must all succeed', async () => {
  const source = await fixture({ together: true, negative: true });
  const r = await cli(source, ['--plate', '1']);
  assert(r.code === 0 && r.result.objects.map((o) => o.number).join() === '2'
    && r.err.some((s) => s.includes('skipped object 1')), r.err.join('\n'));
  const strict = await cli(source, ['--plate', '1', '--object', '1', '--object', '2']);
  assert(strict.code === 1 && strict.fs.size === 1 && strict.err.some((s) => s.includes('negative parts')), 'explicit unsupported object was skipped');
  const none = await cli(await fixture({ negative: true }), ['--plate', '1']);
  assert(none.code === 1 && none.fs.size === 1 && none.err.some((s) => s.includes('none of the selected objects')), 'all-unsupported plate wrote output');
});

Deno.test('project: filtering does not load the mesh on an unselected plate', async () => {
  const zip = new ProjectZip(await fixture());
  const source = new Uint8Array(await (await zip.patch(new Map([['3D/Objects/a.model', null]]))).arrayBuffer());
  const r = await cli(source, ['--plate', '2']);
  assert(r.code === 0 && r.result.objects.map((o) => o.number).join() === '2', r.err.join('\n'));
});

Deno.test('project: absent plate IDs use the same fallback in listing and selection', async () => {
  const zip = new ProjectZip(await fixture());
  const config = (await zip.text(CONFIG)).replace(/<metadata key="plater_id" value="\d+"\/>/g, '');
  const source = new Uint8Array(await (await zip.patch(new Map([[CONFIG, config]]))).arrayBuffer());
  const listing = await cli(source, ['--list-plates']);
  assert(listing.code === 0 && listing.result.plates.map((p) => p.id).join() === '1,2', 'fallback IDs');
  const r = await cli(source, ['--plate', '2']);
  assert(r.code === 0 && r.result.objects.map((o) => o.number).join() === '2', r.err.join('\n'));
});

Deno.test('project: duplicate or empty plate IDs cannot select an ambiguous plate', async () => {
  for (const plateIDs of [[2, 2], ['', 5]]) {
    const r = await cli(await fixture({ plateIDs }), ['--list-plates']);
    assert(r.code === 1 && r.fs.size === 1 && r.err.some((s) => s.includes('empty or duplicate plate ID')), 'ambiguous plate IDs accepted');
    const picked = await cli(await fixture({ plateIDs }), ['--plate', '5']);
    assert(picked.code === 1 && picked.fs.size === 1, 'a plate picked from ambiguous IDs');
    // no plate named: generation runs as it did before --plate existed
    const all = await cli(await fixture({ plateIDs }));
    assert(all.code === 0 && all.result.objects.length === (plateIDs[0] ? 2 : 1), all.err.join('\n'));
  }
});

for (const [label, options, flags, message] of [
  ['shared instances', { duplicate: true }, [], 'shared build instances'],
  ['negative parts', { negative: true }, ['--object', '1'], 'negative parts'],
  ['variable height', { variable: 1 }, ['--object', '1'], 'variable layer'],
  ['missing height', { layer: '' }, [], 'regular layer'],
  ['absent filament', {}, ['--fin-extruder', '3'], 'filament slot'],
]) {
  Deno.test(`project: ${label} refuses without writing partial output`, async () => {
    const r = await cli(await fixture(options), flags);
    assert(r.code === 1 && r.fs.size === 1 && r.err.some((s) => s.includes(message)), r.err.join('\n'));
  });
}

Deno.test('project: explicit regular height overrides variable-height inference; no first-layer substitution', async () => {
  const r = await cli(await fixture({ variable: 1, layer: '' }), ['--layer-height', '0.24']);
  assert(r.code === 0 && r.result.objects.every((o) => o.layerHeight === 0.24), r.err.join('\n'));
});

for (const [label, options] of [['negative part', { negative: true }], ['variable height', { variable: 1 }]]) {
  Deno.test(`project: every-object default skips a ${label} with a warning and fins the rest`, async () => {
    const r = await cli(await fixture(options));
    assert(r.code === 0 && r.result.objects.map((o) => o.number).join() === '2', r.err.join('\n'));
    assert(r.err.some((s) => s.includes('skipped object 1')), 'skip not reported');
  });
}

Deno.test('project: the variable profile marks only its own object', async () => {
  const r = await cli(await fixture({ variable: 2 }));
  assert(r.code === 0 && r.result.objects.map((o) => o.number).join() === '1', r.err.join('\n'));
});

Deno.test('project: a profile number is object order, never a resource ID', async () => {
  // Resource 2 doesn't exist here; 20 would be object 2's ID. Neither is an object's order.
  const r = await cli(await fixture({ variable: 20 }));
  assert(r.code === 0 && r.result.objects.map((o) => o.number).join() === '1,2', r.err.join('\n'));
});

Deno.test('project: a plate set to print by object keeps only its fins a part of the model', async () => {
  const r = await cli(await fixture({ plateSequence: 'by object' }));
  assert(r.code === 0, r.err.join('\n'));
  assert(r.result.objects[0].supportObject === null && r.result.objects[1].supportObject !== null, 'plate override ignored');
  assert(r.err.some((s) => s.includes('object 1 (Part 10) prints by object')), 'no by-object warning');
});

Deno.test('project: OrcaSlicer and QIDI Studio projects in the same layout are accepted', async () => {
  for (const app of ['OrcaSlicer-02.03.01', 'QIDIStudio-02.03.01.51']) {
    const r = await cli(await fixture({ app }), ['--object', '1']);
    assert(r.code === 0 && r.result.objects[0].triangles > 0, `${app}: ${r.err.join('\n')}`);
  }
});

Deno.test('project: a project without the Bambu-style settings is refused by layout', async () => {
  const zip = new ProjectZip(await fixture());
  const source = new Uint8Array(await (await zip.patch(new Map([[CONFIG, null]]))).arrayBuffer());
  const r = await cli(source);
  assert(r.code === 1 && r.err.some((s) => s.includes('Bambu Studio-style project')), r.err.join('\n'));
});

Deno.test('project: by-object printing keeps the fins a part of their model, with a warning', async () => {
  const r = await cli(await fixture({ sequence: 'by object' }), ['--object', '1']);
  assert(r.code === 0 && r.result.objects[0].supportObject === null, r.err.join('\n'));
  assert(r.err.some((s) => s.includes('prints by object')), 'no by-object warning');
  const cfg = xmlTree(await new ProjectZip(r.fs.get(r.result.output)).text(CONFIG));
  assert(children(cfg, 'object').length === 2 && children(children(cfg, 'object')[0], 'part').length === 2, 'fins not a part');
});

for (const [label, member, replace, message] of [
  ['different mesh units', '3D/Objects/a.model', (s) => s.replace('millimeter', 'inch'), 'millimeter units'],
  ['nonfinite vertex', '3D/Objects/a.model', (s) => s.replace(/x="[^"]*"/, 'x="Infinity"'), 'invalid mesh vertex'],
  ['empty triangle index', '3D/Objects/a.model', (s) => s.replace(/v1="[^"]*"/, 'v1=""'), 'invalid triangle references'],
  ['missing mesh object', ROOT, (s) => s.replace('objectid="1"', 'objectid="999"'), 'missing resources'],
  ['invalid component transform', ROOT, (s) => s.replace('transform="1 0 0 0 1 0 0 0 1 0 0 0"', 'transform="1 2"'), 'invalid component/build transform'],
  ['singular component transform', ROOT, (s) => s.replace('transform="1 0 0 0 1 0 0 0 1 0 0 0"', 'transform="0 0 0 0 0 0 0 0 0 0 0 0"'), 'invalid component/build transform'],
  ['duplicate mesh ID', '3D/Objects/a.model', (s) => s.replace('</resources>', '<object id="1"/></resources>'), 'duplicate or invalid mesh object ID'],
  ['cyclic components', '3D/Objects/a.model', (s) => s.replace('</object>', '<components><component objectid="1"/></components></object>'), 'cyclic components'],
]) {
  Deno.test(`project: ${label} refuses without writing partial output`, async () => {
    const zip = new ProjectZip(await fixture());
    const source = new Uint8Array(await (await zip.patch(new Map([[member, replace(await zip.text(member))]]))).arrayBuffer());
    const r = await cli(source, ['--object', '1']);
    assert(r.code === 1 && r.fs.size === 1 && r.err.some((s) => s.includes(message)), r.err.join('\n'));
  });
}

// Fins that stand on the part can leave the supports object with empty layers or
// nothing on the bed, which Bambu Studio and OrcaSlicer refuse (write.js strandedFrom).
// `bore`: every wall stands on the slab. `gap`: one wall reaches the bed under a low
// ledge, and another stands on a tall block, above it.
const stranded = {
  bore: () => Float64Array.from([block(0, 60, 0, 20, 0, 3), block(0, 4, 0, 20, 3, 40), block(4, 40, 0, 20, 36, 40)]
    .flatMap((b) => Array.from(b))),
  gap: () => Float64Array.from([block(0, 60, 0, 20, 0, 24), block(0, 4, 0, 20, 24, 60), block(4, 40, 0, 20, 56, 60),
    block(-20, 0, 0, 20, 12, 16)].flatMap((b) => Array.from(b))),
};
async function finned(source, flags = []) {
  const r = await cli(source, ['--object', '1', ...flags]);
  const zip = new ProjectZip(r.fs.get(r.result.output));
  const xml = await zip.text(SUPPORTS), cfg = xmlTree(await zip.text(CONFIG));
  // each supports.model object's name and z span, in the model's local frame
  const solids = Object.fromEntries([...xml.matchAll(/<object id="\d+" type="model" name="([^"]*)"[^>]*>([\s\S]*?)<\/object>/g)]
    .map((m) => [m[1], [...m[2].matchAll(/<vertex [^>]*\bz="([^"]*)"/g)].map((v) => +v[1])]));
  const parts = children(children(cfg, 'object')[0], 'part').map((p) => [metadata(p).name, p.attrs.subtype, metadata(p).extruder]);
  return { ...r, zip, solids, parts };
}

for (const [shape, ownObject] of [['bore', false], ['gap', true]]) {
  Deno.test(`project: fins a slicer would refuse as their own object join the model (${shape})`, async () => {
    const r = await finned(await fixture({ positions: stranded[shape](), upright: true }), ['--fin-extruder', '2']);
    assert(r.code === 0, r.err.join('\n'));
    assert((r.result.objects[0].supportObject !== null) === ownObject, 'wrong supports object');
    assert(('Part 10 supports' in r.solids) === ownObject, Object.keys(r.solids).join());
    assert(r.solids['Part 10 supports on part']?.length, 'no fins joined the model');
    const moved = r.parts.find((p) => p[0] === 'Part 10 supports on part');
    assert(moved?.[1] === 'normal_part' && moved[2] === '2', JSON.stringify(r.parts));
    assert(r.result.objectResults[0].status === 'processed'
      && r.result.objectResults[0].warnings.some((s) => s.includes('part of the model')), 'not warned');
    const triangles = (await r.zip.text(SUPPORTS)).match(/<triangle /g).length;
    assert(triangles === r.result.objects[0].triangles, 'triangles lost');
    if (ownObject) {
      // the fixture's build transform only translates an upright part, on the plate
      const z = r.solids['Part 10 supports'].sort((a, b) => a - b);
      assert(z[0] <= 0.05, `supports start at ${z[0]}`);
    }
    // reading the output back leaves the moved fins out of the model
    const members = new Map(await Promise.all([...r.zip.entries.keys()].map(async (n) => [n, await r.zip.read(n)])));
    const back = readThreeMFParts(members, { buildIndex: 0, doublePrecision: true, outwardWinding: true }).objects[0];
    assert(back.positions.length === stranded[shape]().length, 'fins read back as model');
  });
}

const roleFlags = ['--fin-extruder', '1', '--tine-extruder', '2', '--interface-extruder', '3', '--interface-mode', 'all'];
const rolePalette = { filament_colour: ['#FFFFFF', '#FFFFFF', '#234567'], filament_type: ['PETG', 'PETG', 'PETG'] };

for (const shape of ['gap', 'bore']) {
  Deno.test(`project: stranded material roles retain their slots and topology (${shape})`, async () => {
    // Flat ledges have no horizontal tines. Slope both ledges so a single
    // role must survive on both sides of the gap, including under reflection.
    const slope = (b) => b.map((v, i) => i % 3 === 2 ? v + b[i - 2] / 2 : v);
    const positions = [...block(0, 60, 0, 20, 0, 30), ...block(0, 4, 0, 20, 30, 60),
      ...slope(block(4, 40, 0, 20, 54, 62)), ...(shape === 'gap' ? slope(block(-20, 0, 0, 20, 16, 20)) : [])];
    const source = await fixture({ positions, upright: true, mirror: true, savedSettings: rolePalette });
    const r = await finned(source, roleFlags);
    assert(r.code === 0, r.err.join('\n'));
    const { supportObject, materials } = r.result.objects[0];
    const mixed = shape === 'gap';
    assert(!!supportObject === mixed, 'wrong supports object');
    const objects = children(xmlTree(await r.zip.text(CONFIG)), 'object');
    const meshes = children(child(xmlTree(await r.zip.text(SUPPORTS)), 'resources'), 'object');
    assert(meshes.length === (mixed ? 6 : 3), JSON.stringify(Object.keys(r.solids)));
    assert(r.result.report.includes(`${meshes.length} support parts added`), r.result.report);
    const faces = [0, 0, 0];
    for (const id of mixed ? ['10', supportObject] : ['10']) {
      const joined = id === '10';
      const parts = children(objects.find((o) => o.attrs.id === id), 'part').filter((p) => metadata(p).name.includes('supports'));
      assert(parts.length === 3, 'expected a body, tine and interface part');
      for (const [i, p] of parts.entries()) {
        const m = metadata(p);
        assert(m.name.endsWith(' supports on part') === joined, m.name);
        for (const k of ['extruder', 'wall_filament', 'sparse_infill_filament', 'solid_infill_filament']) {
          assert(+m[k] === i + 1, `${m.name} lost ${k}`);
        }
        const z = r.solids[m.name];
        assert(z.length && z.every((v) => joined ? v >= 30 : v < 16), m.name);
        const mesh = child(meshes.find((o) => o.attrs.id === p.attrs.id), 'mesh');
        faces[i] += children(child(mesh, 'triangles'), 'triangle').length;
      }
    }
    equal(faces, materials.map((m) => m.triangles), 'the split lost material triangles');
    const members = new Map(await Promise.all([...r.zip.entries.keys()].map(async (n) => [n, await r.zip.read(n)])));
    const back = readThreeMFParts(members, { buildIndex: 0, doublePrecision: true, outwardWinding: true }).objects[0];
    assert(back.positions.length === positions.length, 'joined materials imported as model faces');
  });
}

Deno.test('project: stranded material roles stay separate if a cutter reaches them', async () => {
  const source = await fixture({ positions: stranded.gap(), upright: true, savedSettings: rolePalette,
    cutters: [{ positions: block(-6, 58, 8, 12, 30, 34) }] });
  const r = await finned(source, roleFlags);
  assert(r.code === 1 && r.result.outputWritten && r.result.summary.unprintable === 1, r.err.join('\n'));
  assert(r.result.objectResults[0].warnings.some((s) => s.includes('negative part reaches')));
  // These flat ledges have interfaces but no horizontal tines.
  assert(Object.keys(r.solids).length === 2 && !r.parts.some(([name]) => name.endsWith(' supports on part')));
  equal(r.result.objects[0].materials.map((m) => m.filament), [1, 3], 'wrong slots on refused supports');
});

Deno.test('project: stranded fins a negative part reaches stay apart, warned and not a success', async () => {
  // a cutter inside the block the upper wall runs through, clear of the faces
  const cutter = { positions: block(-6, 58, 8, 12, 30, 34) };
  const source = await fixture({ positions: stranded.gap(), upright: true, cutters: [cutter] });
  const r = await finned(source);
  assert(r.code === 1 && r.result.outputWritten, `exit ${r.code}: ${r.err.join('\n')}`);
  assert(!('Part 10 supports on part' in r.solids) && 'Part 10 supports' in r.solids, 'fins moved under a cutter');
  const o = r.result.objectResults[0];
  assert(o.status === 'unprintable' && r.result.summary.unprintable === 1 && r.result.summary.processed === 0, JSON.stringify(o));
  assert(o.warnings.some((s) => s.includes('may refuse')) && r.err.some((s) => s.includes('may refuse')), 'not warned');
  assert(r.result.report.includes('0 objects processed, 1 with supports the slicer may refuse'), r.result.report);
});

// A cut body whose bottom is 22 mm up, and the connector plug it stands on.
const cutTee = () => Float64Array.from([block(-20, 20, -10, 10, 22, 26), block(-4, 4, -10, 10, 26, 50),
  block(-45, 45, -10, 10, 50, 54)].flatMap((b) => Array.from(b)));

Deno.test('project: a cut connector plug typed "other" is part of the model, so fins stand on the bed', async () => {
  // Bambu Studio writes the mesh a plug and its socket share once, typed by the half
  // it wrote first: "other" when that was the socket's negative part.
  const plug = { positions: block(-10, 10, -10, 10, 0, 22.2), subtype: 'normal_part', objectType: 'other' };
  const r = await finned(await fixture({ positions: cutTee(), upright: true, cutters: [plug] }));
  assert(r.code === 0 && r.result.objectResults[0].status === 'processed', `exit ${r.code}: ${r.err.join('\n')}`);
  assert(!('Part 10 supports on part' in r.solids), 'fins joined the model');
  assert(Math.min(...r.solids['Part 10 supports']) <= 0.05, `supports start at ${Math.min(...r.solids['Part 10 supports'])}`);
});

Deno.test('project: fins under an object that floats stay apart, warned and not a success', async () => {
  const r = await finned(await fixture({ positions: cutTee(), upright: true }));
  assert(writtenUnprintable(r), `exit ${r.code}: ${r.err.join('\n')}`);
  assert(!('Part 10 supports on part' in r.solids) && r.solids['Part 10 supports']?.length, Object.keys(r.solids).join());
  assert(Math.min(...r.solids['Part 10 supports']) > 0.05, 'the shape no longer strands its fins');
  const warnings = r.result.objectResults[0].warnings;
  assert(warnings.some((s) => s.includes('fins start above the bed')), warnings.join());
  assert(!warnings.some((s) => s.includes('negative part')), 'blamed a negative part');
});

Deno.test('project: by object, fins that start above the bed are warned and not a success', async () => {
  // They are a part of the model, so no slicer refuses them for it: nothing else would say
  const lifted = stranded.bore().map((v, i) => i % 3 === 2 ? v + 22 : v);
  const r = await finned(await fixture({ positions: lifted, upright: true, sequence: 'by object' }));
  assert(writtenUnprintable(r), `exit ${r.code}: ${r.err.join('\n')}`);
  assert(r.result.objects[0].supportObject === null && r.solids['Part 10 supports']?.length, 'fins left the model');
  const said = (s) => s.includes('fins start above the bed') && s.includes('mid-air');
  assert(r.result.objectResults[0].warnings.some(said) && r.err.some(said), r.err.join('\n'));
  // the same shape on the bed: a success, with only the by-object warning
  const ok = await finned(await fixture({ positions: stranded.bore(), upright: true, sequence: 'by object' }));
  assert(ok.code === 0 && ok.result.objectResults[0].status === 'processed'
    && !ok.result.objectResults[0].warnings.some((s) => s.includes('above the bed')), ok.err.join('\n'));
});

Deno.test('project: mirrored build keeps its pose and outward supports', async () => {
  const r = await cli(await fixture({ mirror: true }), ['--object', '1']);
  assert(r.code === 0 && r.result.objects[0].triangles > 0, r.err.join('\n'));
  const zip = new ProjectZip(r.fs.get(r.result.output));
  const members = new Map(await Promise.all([...zip.entries.keys()].map(async (n) => [n, await zip.read(n)])));
  const fins = readThreeMFParts(members, { buildIndex: 2, doublePrecision: true, outwardWinding: true }).objects[0].positions;
  let volume = 0;
  for (let i = 0; i < fins.length; i += 9) {
    volume += fins[i] * (fins[i + 4] * fins[i + 8] - fins[i + 5] * fins[i + 7])
      - fins[i + 1] * (fins[i + 3] * fins[i + 8] - fins[i + 5] * fins[i + 6])
      + fins[i + 2] * (fins[i + 3] * fins[i + 7] - fins[i + 4] * fins[i + 6]);
  }
  assert(volume > 0, 'mirrored supports wound inward');
});

Deno.test('project: generated project cannot be finned twice', async () => {
  const first = await cli(await fixture()), second = await cli(first.fs.get(first.result.output));
  assert(second.code === 1 && second.fs.size === 1 && second.err.some((s) => s.includes('already has generated fins')), 'duplicate fins accepted');
});

Deno.test('project: overwrite never replaces another source in a batch', async () => {
  const source = await fixture();
  const r = await cli(source, ['part-fins-project.3mf', '--overwrite'], { 'part-fins-project.3mf': source });
  assert(r.code === 1 && r.err.some((s) => s.includes('unsafe output')), 'source collision accepted');
  equal(r.fs.get('part.3mf'), source, 'first source changed');
  equal(r.fs.get('part-fins-project.3mf'), source, 'second source changed');
});

Deno.test('project: mode rejects conflicting flags before reading inputs', async () => {
  for (const flags of [['--rot', '0,45,0'], ['--fins-only'], ['--fin-extruder', '0']]) {
    const r = await cli(new Uint8Array(), flags);
    assert(r.code === 2 && r.fs.size === 1, `accepted ${flags}`);
  }
});

Deno.test('project ZIP: corruption rejected and replacement/deletion retains opaque members', async () => {
  const source = await fixture(), zip = new ProjectZip(source);
  const replaced = new ProjectZip(new Uint8Array(await (await zip.patch(new Map([
    [SETTINGS, 'replacement'], ['Metadata/plate_1.gcode', null], ['new.txt', 'new'],
  ]))).arrayBuffer()));
  assert(await replaced.text(SETTINGS) === 'replacement' && await replaced.text('new.txt') === 'new', 'patch');
  assert(!replaced.entries.has('Metadata/plate_1.gcode'), 'delete');
  const corrupt = source.slice(), e = zip.entries.get(SETTINGS);
  corrupt[e.start] ^= 255;
  let threw = false;
  try { await new ProjectZip(corrupt).read(SETTINGS); } catch { threw = true; }
  assert(threw, 'corrupt data accepted');
});

Deno.test('project XML: escaped names and self-closing nodes survive insertion', () => {
  const text = '<root><item name="a &amp; b &quot;&gt;&quot;"/></root>', root = xmlTree(text);
  assert(child(root, 'item').attrs.name === 'a & b ">"', 'attribute decode');
  assert(editXML(text, [insert(child(root, 'item'), '<child/>')])
    === '<root><item name="a &amp; b &quot;&gt;&quot;"><child/></item></root>', 'self-closing insertion');
});

Deno.test('project IO: aliases/symlinks/hard links cannot overwrite source; complete atomic output only', async () => {
  const dir = await Deno.makeTempDir();
  try {
    const source = `${dir}/source.3mf`, output = `${dir}/out.3mf`;
    await Deno.writeTextFile(source, 'original');
    await Deno.symlink(source, `${dir}/symlink.3mf`);
    await Deno.link(source, `${dir}/hardlink.3mf`);
    for (const target of [source, `${dir}/../${dir.split('/').pop()}/source.3mf`, `${dir}/symlink.3mf`, `${dir}/hardlink.3mf`]) {
      let threw = false;
      try { await writeProject(source, target, bytes('bad'), true); } catch { threw = true; }
      assert(threw, `accepted ${target}`);
    }
    await writeProject(source, output, bytes('complete'));
    assert(await Deno.readTextFile(output) === 'complete', 'new output');
    let refused = false;
    try { await checkProjectOutput(source, output); } catch { refused = true; }
    assert(refused, 'existing output not protected');
    await writeProject(source, output, bytes('replacement'), true);
    assert(await Deno.readTextFile(output) === 'replacement' && await Deno.readTextFile(source) === 'original', 'overwrite');
    const names = [];
    for await (const entry of Deno.readDir(dir)) names.push(entry.name);
    assert(!names.some((n) => n.startsWith('.support-fins')), 'temporary file leaked');
  } finally { await Deno.remove(dir, { recursive: true }); }
});

Deno.test('project check: read-only settings/mesh checks, even when output already exists', async () => {
  const source = await fixture(), before = source.slice();
  const forbidden = () => { throw new Error('check touched output'); };
  const r = await cli(source, ['--check'], { 'part-fins-project.3mf': bytes('keep') },
    { write: forbidden, checkProjectOutput: forbidden, writeProject: forbidden });
  assert(r.code === 0 && r.fs.size === 2, r.err.join('\n'));
  equal(source, before, 'check changed source');
  assert(new TextDecoder().decode(r.fs.get('part-fins-project.3mf')) === 'keep', 'existing output changed');
  assert(r.result.mode === 'check' && r.result.output === null && !r.result.outputWritten, 'check claims output');
  assert(r.result.objects.length === 0 && r.result.summary.compatible === 2, 'check claims generated objects');
  assert(r.result.objectResults.map((o) => o.plate).join() === '1,2', 'lost plate identities');
  assert(r.result.objectResults.every((o) => o.status === 'compatible' && o.layerHeight === 0.16), 'settings not resolved');
});

Deno.test('project check: all selected objects inspected, including explicit incompatible selections', async () => {
  const source = await fixture({ negative: true });
  for (const flags of [[], ['--object', '1', '--object', '2']]) {
    const r = await cli(source, ['--check', ...flags]);
    assert(r.code === 1 && r.out.length === 1 && !r.err.length && r.fs.size === 1, 'check stream/exit/write');
    const [bad, good] = r.result.objectResults;
    assert(bad.status === 'incompatible' && bad.reason.includes('negative parts'), 'missing blocking reason');
    assert(good.status === 'compatible' && r.result.summary.selected === 2, 'check stopped at first problem');
  }
  const selected = await cli(source, ['--check', '--object', '2', '--object', 'Part 20']);
  assert(selected.code === 0 && selected.result.summary.selected === 1, 'selection not respected/deduplicated');
});

Deno.test('project check: all-incompatible results are still a complete check report', async () => {
  const r = await cli(await fixture({ duplicate: true }), ['--check']);
  assert(r.code === 1 && r.result.summary.incompatible === 2 && !r.err.length, 'incomplete all-incompatible report');
  assert(r.result.objectResults.every((o) => o.reason.includes('shared build instances')), 'lost reasons');
});

Deno.test('project check: selection respects printable state and rejects invalid selectors', async () => {
  const source = await fixture({ printable: false });
  const r = await cli(source, ['--check']);
  assert(r.code === 0 && r.result.summary.selected === 1, 'checked nonprintable object');
  for (const object of ['2', 'missing']) {
    const bad = await cli(source, ['--check', '--object', object]);
    assert(bad.code === 1 && !bad.out.length && !JSON.parse(bad.err.at(-1)).outputWritten, 'bad selection accepted');
  }
});

Deno.test('project check: overrides resolve compatibility and warnings remain informational', async () => {
  const source = await fixture({ variable: 1, plateSequence: 'by object' });
  const bad = await cli(source, ['--check']);
  assert(bad.code === 1 && bad.result.objectResults[0].reason.includes('--layer-height'), 'missing corrective hint');
  const r = await cli(source, ['--check', '--layer-height', '0.24', '--fin-extruder', '2']);
  assert(r.code === 0 && r.result.objectResults.every((o) => o.layerHeight === 0.24 && o.filament === 2), 'overrides ignored');
  assert(r.result.objectResults[0].warnings.some((s) => s.includes('prints by object')), 'missing plate warning');
  assert(r.result.objectResults.every((o) => o.warnings.some((s) => s.includes('native slicer supports'))), 'missing native support warnings');
  const off = await cli(source, ['--check', '--layer-height', '0.24', '--disable-native-supports']);
  assert(off.code === 0 && off.result.objectResults.every((o) => !o.warnings.some((s) => s.includes('native slicer supports'))), 'disabled native supports warned');
});

for (const [label, member, change, message, affected = 1] of [
  ['missing mesh', '3D/Objects/a.model', () => null, 'missing project member'],
  ['invalid vertex', '3D/Objects/a.model', (s) => s.replace(/x="[^"]*"/, 'x="NaN"'), 'invalid mesh vertex'],
  ['invalid triangle', '3D/Objects/a.model', (s) => s.replace(/v1="[^"]*"/, 'v1="99999"'), 'invalid triangle references'],
  ['wrong units', '3D/Objects/a.model', (s) => s.replace('millimeter', 'inch'), 'millimeter units'],
  ['cyclic file references', '3D/Objects/a.model', (s) => s.replace('</object>', '<components><component objectid="1" p:path="/3D/Objects/a.model"/></components></object>'), 'cyclic model-part references'],
  // The existing strict reader parses all root transforms for each selection;
  // a malformed shared manifest prevents either object from being loaded.
  ['invalid transform', ROOT, (s) => s.replace('transform="1 0 0 0 1 0 0 0 1 0 0 0"', 'transform="1 2"'), 'invalid component/build transform', 2],
  ['inline components', ROOT, (s) => s.replace('p:path="/3D/Objects/a.model"', ''), 'inline component meshes'],
]) {
  Deno.test(`project check: ${label} reported without hiding other objects`, async () => {
    const zip = new ProjectZip(await fixture());
    const source = new Uint8Array(await (await zip.patch(new Map([[member, change(await zip.text(member))]]))).arrayBuffer());
    const r = await cli(source, ['--check']);
    assert(r.code === 1 && r.fs.size === 1, 'check accepted invalid mesh or wrote output');
    assert(r.result.objectResults[0].reason.includes(message), r.result.objectResults[0].reason);
    assert(r.result.summary.incompatible === affected && r.result.summary.not_processed === 0, 'later object not checked');
  });
}

Deno.test('project check: corrupt mesh bytes fail even though metadata can be listed', async () => {
  const source = await fixture(), zip = new ProjectZip(source);
  source[zip.entries.get('3D/Objects/a.model').start] ^= 255;
  const listed = await cli(source, ['--list-objects']);
  assert(listed.code === 0 && !('objectResults' in listed.result), 'listing contract changed');
  const r = await cli(source, ['--check']);
  assert(r.code === 1 && r.result.summary.incompatible === 1 && r.result.summary.compatible === 1, 'corrupt payload not detected');
});

Deno.test('project check: unreadable project/manifests use existing fatal-error stream', async () => {
  const zip = new ProjectZip(await fixture());
  for (const source of [bytes('not a zip'), new Uint8Array(await (await zip.patch(new Map([
    ['[Content_Types].xml', '<broken>'],
  ]))).arrayBuffer())]) {
    const r = await cli(source, ['--check']);
    assert(r.code === 1 && !r.out.length && r.fs.size === 1, 'fatal check stream/write');
    const error = JSON.parse(r.err.at(-1));
    assert(error.error && error.mode === 'check' && !error.outputWritten, 'missing fatal check context');
  }
});

Deno.test('project report: mixed generation retains successful objects and adds all selected outcomes', async () => {
  const r = await cli(await fixture({ negative: true }));
  assert(r.code === 0 && r.result.outputWritten && r.result.mode === 'generate', 'partial generation behavior changed');
  assert(r.result.objects.length === 1 && r.result.objects[0].number === 2, 'legacy objects changed');
  const [skipped, done] = r.result.objectResults;
  assert(skipped.status === 'skipped' && skipped.reason.includes('negative parts'), 'missing skipped outcome');
  assert(done.status === 'processed' && r.result.summary.processed === 1 && r.result.summary.skipped === 1, 'counts incomplete');
  assert(r.result.report.includes('skipped') && r.result.report.includes('Part 10'), 'human report omits skip');
});

Deno.test('project report: no generated supports is separate from skipped or unchecked', async () => {
  const zip = new ProjectZip(await fixture());
  const root = (await zip.text(ROOT)).replace(/transform="[^"]*"/g, 'transform="1 0 0 0 1 0 0 0 1 0 0 0"');
  const source = new Uint8Array(await (await zip.patch(new Map([[ROOT, root]]))).arrayBuffer());
  const r = await cli(source, ['--pad-style', 'off', '--no-sway']);
  assert(r.code === 0 && r.result.outputWritten && r.result.objects.every((o) => o.triangles === 0), 'fixture generated supports');
  assert(r.result.summary.no_supports === 2 && r.result.summary.skipped === 0, 'zero-support result missing');
});

Deno.test('project report: explicit planning failure marks remaining selections not processed', async () => {
  const r = await cli(await fixture({ negative: true }), ['--object', '1', '--object', '2']);
  assert(r.code === 1 && !r.out.length && r.fs.size === 1, 'explicit failure published output');
  const error = JSON.parse(r.err.at(-1));
  assert(!error.outputWritten && error.summary.failed === 1 && error.summary.not_processed === 1, 'lost abort outcomes');
  assert(error.objectResults[0].reason.includes('negative parts'), 'failure reason lost');
});

Deno.test('project report: later explicit mesh failure retains computation results without claiming output', async () => {
  const zip = new ProjectZip(await fixture());
  const source = new Uint8Array(await (await zip.patch(new Map([['3D/Objects/b.model', null]]))).arrayBuffer());
  const r = await cli(source, ['--object', '1', '--object', '2']);
  const error = JSON.parse(r.err.at(-1));
  assert(r.code === 1 && r.fs.size === 1 && !error.outputWritten, 'failed run claims output');
  assert(error.summary.processed === 1 && error.summary.failed === 1, 'known outcomes lost');
});

Deno.test('project report: all-skipped and output-write failures retain their complete outcomes', async () => {
  const skipped = await cli(await fixture({ duplicate: true }));
  const s = JSON.parse(skipped.err.at(-1));
  assert(skipped.code === 1 && s.summary.skipped === 2 && !s.outputWritten, 'all-skipped result');
  const failed = await cli(await fixture(), [], {}, { writeProject: () => { throw new Error('disk full'); } });
  const f = JSON.parse(failed.err.at(-1));
  assert(failed.code === 1 && failed.fs.size === 1 && f.summary.processed === 2 && !f.outputWritten, 'write failure lost results');
  assert(f.error === 'disk full', 'write error lost');
});

Deno.test('project check: conflicting flags rejected before input is read', async () => {
  for (const flags of [['--list-objects'], ['-o', 'out.3mf'], ['--overwrite'], ['--rot', '0,45,0'], ['--fins-only'], ['--check=yes']]) {
    const r = await cli(bytes('invalid'), ['--check', ...flags], {}, { read: () => { throw new Error('read input'); } });
    assert(r.code === 2 && !r.err.some((s) => s.includes('read input')), `accepted ${flags}`);
  }
  const errors = [];
  const code = await run(['part.3mf', '--check'], { err: (s) => errors.push(s) });
  assert(code === 2 && errors[0].includes('require --preserve-project'), 'check accepted outside project mode');
});

Deno.test('project check: batch reports every input and preserves a nonzero aggregate result', async () => {
  const r = await cli(await fixture({ negative: true }), ['--check', 'good.3mf'], { 'good.3mf': await fixture() });
  assert(r.code === 1 && r.out.length === 2 && r.fs.size === 2, 'batch stopped early or wrote output');
  assert(JSON.parse(r.out[0]).summary.incompatible === 1 && JSON.parse(r.out[1]).summary.compatible === 2, 'batch results lost');
});

Deno.test('project report: terminal output explains check, generation and abort outcomes', async () => {
  for (const [flags, expectedCode, expected] of [
    [['--check'], 1, ['compatibility only', 'no fins generated', 'incompatible', 'compatible']],
    [[], 0, ['output written', 'skipped', 'processed']],
    [['--object', '1', '--object', '2'], 1, ['no output written', 'failed', 'not processed']],
  ]) {
    const out = [], err = [];
    const code = await run(['part.3mf', '--preserve-project', ...flags], {
      read: async () => await fixture({ negative: true }), out: (s) => out.push(s), err: (s) => err.push(s),
      checkProjectOutput: () => {}, writeProject: () => {},
    });
    const text = [...out, ...err].join('\n');
    assert(code === expectedCode && expected.every((s) => text.includes(s)), text);
    assert(text.includes('Part 10') && text.includes('Part 20') && text.includes('negative parts'), 'missing object identities/reason');
  }
});

async function diskProject(fn, options = {}) {
  const dir = await Deno.makeTempDir(), input = `${dir}/part.3mf`;
  try {
    const source = await fixture({ ...options, steep: true }); await Deno.writeFile(input, source);
    const call = async (flags = [], wrap = (c) => c, writer = writeProject) => {
      const out = [], err = [], hits = [], saved = [];
      const code = await run([input, '--preserve-project', '--json', ...flags], {
        read: (p) => Deno.readFile(p), out: (s) => out.push(s), err: (s) => err.push(s),
        checkProjectOutput, writeProject: writer,
        openProjectCache: async (r) => {
          const cache = await openProjectCache(r, async () => 'integration-test');
          return wrap({ ...cache,
            load: async (n) => { const result = await cache.load(n); if (result) hits.push(n); return result; },
            save: async (n, data) => { await cache.save(n, data); saved.push(n); } });
        },
      });
      return { code, out, err, hits, saved, result: out[0] ? JSON.parse(out[0]) : null };
    };
    await fn({ dir, input, source, call });
  } finally { await Deno.remove(dir, { recursive: true }); }
}

Deno.test('project resume: interrupted run reuses completed objects; output equals fresh run', () => diskProject(async ({ dir, input, source, call }) => {
  const stopped = await call(['--resume'], (cache) => ({ ...cache,
    load: (n) => { if (n === 2) throw new Error('simulated interruption'); return cache.load(n); } }));
  assert(stopped.code === 1 && stopped.saved.join() === '1', 'interruption did not retain object 1');
  let outputExists = true;
  try { await Deno.stat(`${dir}/part-fins-project.3mf`); } catch { outputExists = false; }
  assert(!outputExists, 'interruption published partial output');
  const resumed = await call(['--resume', '-o', `${dir}/resumed.3mf`]);
  assert(resumed.code === 0 && resumed.hits.join() === '1' && resumed.saved.join() === '2', resumed.err.join('\n'));
  const fresh = await call(['-o', `${dir}/fresh.3mf`]);
  assert(fresh.code === 0 && !fresh.hits.length && !fresh.saved.length, fresh.err.join('\n'));
  assert(fresh.result.objects.every((o) => o.stats.finTriangles > 0 && o.stats.padTriangles > 0), 'fixture needs both fins and bed pads');
  assert(JSON.stringify(resumed.result.objects) === JSON.stringify(fresh.result.objects), 'resumed object report changed');
  const a = new ProjectZip(await Deno.readFile(`${dir}/resumed.3mf`));
  const b = new ProjectZip(await Deno.readFile(`${dir}/fresh.3mf`));
  assert([...a.entries.keys()].join() === [...b.entries.keys()].join(), 'archive members changed on resume');
  for (const name of a.entries.keys()) {
    const x = await a.read(name), y = await b.read(name);
    if (name === ROOT || name === SUPPORTS) {
      const normalize = (v) => new TextDecoder().decode(v).replace(/p:UUID="[^"]*"/g, 'p:UUID="same"');
      assert(normalize(x) === normalize(y), `resumed geometry/project differs: ${name}`);
    } else equal(x, y, `resumed archive data changed: ${name}`);
  }
  equal(await Deno.readFile(input), source, 'source project changed');
  let cacheExists = true;
  try { await Deno.stat(`${input}.fins-cache`); } catch { cacheExists = false; }
  assert(!cacheExists, 'cache retained after successful output');
}));

Deno.test('project resume: final-output failure retains all checkpoints and retries without generation', () => diskProject(async ({ call }) => {
  const failed = await call(['--resume'], (c) => c, () => { throw new Error('output unavailable'); });
  assert(failed.code === 1 && failed.saved.join() === '1,2', 'output failure lost work');
  const done = await call(['--resume']);
  assert(done.code === 0 && done.hits.join() === '1,2' && !done.saved.length, done.err.join('\n'));
}));

Deno.test('project resume: Separate walls reuses matching checkpoints and invalidates the opposite setting', () => diskProject(async ({ call }) => {
  const flags = ['--resume', '--mode', 'full', '--separate-walls', 'on'];
  const failOutput = () => { throw new Error('output unavailable'); };
  const initial = await call(flags, (c) => c, failOutput);
  assert(initial.code === 1 && initial.saved.join() === '1,2', 'did not checkpoint both objects');
  const same = await call(flags, (c) => c, failOutput);
  assert(same.code === 1 && same.hits.join() === '1,2' && !same.saved.length, 'matching settings not reused');
  const changed = await call(['--resume', '--mode', 'full', '--separate-walls', 'off']);
  assert(changed.code === 0 && !changed.hits.length && changed.saved.join() === '1,2', 'stale separation reused');
  assert(changed.err.some((s) => s.includes('no compatible checkpoints')), 'cache invalidation not explained');
}));

Deno.test('project resume: a changed nozzle override or saved diameter cannot reuse old geometry', async () => {
  for (const change of ['override', 'project']) await diskProject(async ({ input, source, call }) => {
    const failed = await call(['--resume'], (c) => c, () => { throw new Error('output unavailable'); });
    assert(failed.code === 1 && failed.saved.join() === '1,2', 'setup did not checkpoint');
    if (change === 'project') {
      const zip = new ProjectZip(source), settings = JSON.parse(await zip.text(SETTINGS));
      settings.nozzle_diameter = ['0.8'];
      await Deno.writeFile(input, new Uint8Array(await (await zip.patch(new Map([[SETTINGS, JSON.stringify(settings)]]))).arrayBuffer()));
    }
    const r = await call(['--resume', ...(change === 'override' ? ['--nozzle', '0.8'] : [])]);
    assert(r.code === 0 && !r.hits.length && r.saved.join() === '1,2', `${change}: stale nozzle checkpoint reused`);
    assert(r.result.objects.every((o) => o.nozzle === 0.8 && o.nozzleSource === change), 'wrong resumed settings');
  });
});

Deno.test('project resume: checkpoint-write failure aborts default mode instead of skipping the object', () => diskProject(async ({ call }) => {
  const failed = await call(['--resume'], (c) => ({ ...c, save: (n, data) => {
    if (n === 2) throw new Error('checkpoint disk full');
    return c.save(n, data);
  } }));
  assert(failed.code === 1 && failed.saved.join() === '1' && failed.err.some((s) => s.includes('checkpoint disk full')), 'write failure swallowed');
  assert(!failed.err.some((s) => s.includes('skipped object 2')), 'cache failure treated as unsupported model');
  const resumed = await call(['--resume']);
  assert(resumed.code === 0 && resumed.hits.join() === '1' && resumed.saved.join() === '2', resumed.err.join('\n'));
}));

Deno.test('project resume: default skips are never cached; explicit selections still fail', () => diskProject(async ({ call }) => {
  const first = await call(['--resume'], (c) => c, () => { throw new Error('output unavailable'); });
  assert(first.code === 1 && first.saved.join() === '2', 'skipped object cached');
  const explicit = await call(['--resume', '--object', '1']);
  assert(explicit.code === 1 && !explicit.saved.length && explicit.err.some((s) => s.includes('negative parts')), 'explicit failure changed');
  const resumed = await call(['--resume']);
  assert(resumed.code === 0 && resumed.hits.join() === '2' && resumed.err.some((s) => s.includes('skipped object 1')), resumed.err.join('\n'));
}, { negative: true }));

Deno.test('project resume: invalid flags fail before touching files', async () => {
  for (const flags of [
    ['--resume'], ['--preserve-project', '--cache-dir', 'cache'],
    ['--preserve-project', '--resume', '--list-objects'], ['--preserve-project', '--resume=yes'],
    ['--preserve-project', '--resume', '--list-plates'], ['--preserve-project', '--resume', '--check'],
    ['--preserve-project', '--resume', '--cache-dir='], ['--preserve-project', '--resume', '--cache-dir'],
  ]) {
    let touched = false;
    const code = await run(['part.3mf', ...flags], { read: () => { touched = true; }, out() {}, err() {} });
    assert(code === 2 && !touched, `bad flags accepted: ${flags}`);
  }
});

Deno.test('project resume: a killed subprocess leaves durable checkpoints reusable by the real CLI', () => diskProject(async ({ dir, input }) => {
  // Stop exactly after committing the first checkpoint, not a timing-dependent
  // sleep during geometry. The child then dies without finally/cleanup handlers.
  const url = (file) => JSON.stringify(new URL(`../${file}`, import.meta.url).href);
  const script = `${dir}/interrupt.mjs`;
  await Deno.writeTextFile(script, `
    import { run } from ${url('cli.js')};
    import { openProjectCache } from ${url('project-cache.js')};
    import { checkProjectOutput, writeProject } from ${url('project-io.js')};
    await run(Deno.args, { read: Deno.readFile, out() {}, err() {}, checkProjectOutput, writeProject,
      openProjectCache: async (r) => {
        const c = await openProjectCache(r);
        return { ...c, save: async (n, data) => { await c.save(n, data);
          console.error('CHECKPOINT_READY'); await new Promise(() => {}); } };
      } });
  `);
  const child = new Deno.Command(Deno.execPath(), { args: ['run', '-A', script, input, '--preserve-project', '--resume'],
    stdout: 'null', stderr: 'piped' }).spawn();
  const reader = child.stderr.getReader();
  let timer, received = '';
  try {
    await Promise.race([
      (async () => { while (!received.includes('CHECKPOINT_READY')) {
        const { done, value } = await reader.read();
        if (done) throw new Error(`checkpoint child exited early: ${received}`);
        received += new TextDecoder().decode(value);
      } })(),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('checkpoint child timed out')), 30000); }),
    ]);
  } finally {
    clearTimeout(timer);
    try { child.kill('SIGKILL'); } catch { /* already exited */ }
    await child.status; await reader.cancel(); reader.releaseLock();
  }
  const command = new Deno.Command(Deno.execPath(), { args: ['run', '-RW',
    new URL('../support-fins.js', import.meta.url).href, input, '--preserve-project', '--resume', '--json'],
    stdout: 'piped', stderr: 'piped' });
  const result = await command.output(), err = new TextDecoder().decode(result.stderr);
  assert(result.code === 0 && err.includes('object 1: reusing completed checkpoint'), err);
  assert(!err.includes('object 2: reusing'), 'interrupted object falsely completed');
  assert(JSON.parse(new TextDecoder().decode(result.stdout)).objects.length === 2, 'resumed CLI omitted an object');
}));

// Negative parts: actual printable bodies plus independent cutter components.
const cavity = () => ({ positions: block(2, 18, -1, 21, 2, 12) });
// Walls standing inside a cut cavity start above the bed, and can't join the model
// (the cutter would cut them away): the slicer refuses that supports object, so the
// project is written but the run exits 1.
const writtenUnprintable = (r) => r.code === 1 && r.result.outputWritten && r.result.summary.unprintable > 0;
const normalizedXML = (s) => s.replace(/p:UUID="[^"]*"/g, 'p:UUID="same"');
const nodeText = (xml, id, inResources = false) => {
  const root = xmlTree(xml), parent = inResources ? child(root, 'resources') : root;
  const node = children(parent, 'object').find((o) => o.attrs.id === id);
  return xml.slice(node.start, node.end);
};

for (const mode of ['auto', 'full']) for (const mirror of [false, true]) {
  Deno.test(`project negatives: ${mode}, mirror ${mirror} cuts all occurrences and preserves editable source`, async () => {
    const source = await fixture({ upright: true, mirror, cutters: [cavity(), {
      positions: block(0, 2, 0, 4, 0, 4), transform: '-1 0 0 0 1 0 0 0 1 20 8 3', repeat: 2,
    }] });
    const r = await cli(source, ['--object', '1', '--mode', mode]);
    assert(writtenUnprintable(r) && r.result.objects[0].triangles > 0, r.err.join('\n'));
    const original = new ProjectZip(source), saved = new ProjectZip(r.fs.get(r.result.output));
    // ZIP headers and compressed mesh payloads, not merely equivalent decoded meshes.
    for (const name of ['3D/Objects/a.model', '3D/Objects/b.model', '3D/Objects/cutter0.model',
      '3D/Objects/cutter1.model', SETTINGS, 'Auxiliaries/私有.bin']) {
      const a = original.entries.get(name), b = saved.entries.get(name);
      equal(original.bytes.subarray(a.offset, a.end), saved.bytes.subarray(b.offset, b.end), `changed original ${name}`);
    }
    for (const name of [CONFIG, ROOT]) for (const id of ['10', '20']) {
      assert(nodeText(await original.text(name), id, name === ROOT) === nodeText(await saved.text(name), id, name === ROOT),
        `changed body/cutter metadata or unselected object: ${name} ${id}`);
    }
    const members = new Map(await Promise.all([...original.entries.keys()].map(async (n) => [n, await original.read(n)])));
    const body = readThreeMFParts(members, { buildIndex: 0, doublePrecision: true, outwardWinding: true }).objects[0];
    const cut = await cutNegatives(body);
    assert(cut.cut === 3 && !cut.uncut && !cut.why, 'fixture did not apply every cutter occurrence');
    const opts = optionsFromDialog({ mode, layerHeight: 0.16, nozzle: 0.4 });
    assert(computeFins(body.positions, opts).triangles.length === 0, 'solid body should need no fins');
    const direct = computeFins(cut.positions, opts), objects = (await readThreeMF(saved.bytes)).objects;
    assert(objects.length === 3 && objects[0].extras.length === 3, 'cutters lost or fins attached to body');
    equal(objects[0].positions, (await readThreeMF(source)).objects[0].positions, 'body replaced by boolean result');
    const savedMembers = new Map(await Promise.all([...saved.entries.keys()].map(async (n) => [n, await saved.read(n)])));
    const fin = readThreeMFParts(savedMembers, { buildIndex: 2, doublePrecision: true, outwardWinding: true }).objects[0].positions;
    const offset = [direct.offset.x, direct.offset.y, direct.offset.z];
    assert(fin.length === direct.triangles.length, 'did not generate from cut shape');
    for (let j = 0; j < fin.length; j++) assertClose(fin[j], direct.triangles[j] - offset[j % 3], 4e-5, `fin vertex ${j}`);
    const root = xmlTree(await saved.text(ROOT)), items = children(child(root, 'build'), 'item');
    assert(items[0].attrs.transform === items[2].attrs.transform, 'support pose changed');
    const cfg = xmlTree(await saved.text(CONFIG)), supportID = r.result.objects[0].supportObject;
    assert(children(child(cfg, 'plate'), 'model_instance').some((i) => metadata(i).object_id === supportID), 'wrong support plate');
    assert(metadata(children(cfg, 'object').find((o) => o.attrs.id === supportID)).enable_support === '0', 'support object has native supports');
    assert(r.result.objectResults.length === 1 && r.result.objectResults[0].status === 'unprintable', 'unexpected report');
  });
}

// Closed cylinder along X, cutting a genuine circular bore through the cube.
function cylinder(diameter) {
  const points = [], segments = 96, ring = (x, i) => [x, 10 + diameter / 2 * Math.cos(i * 2 * Math.PI / segments),
    10 + diameter / 2 * Math.sin(i * 2 * Math.PI / segments)];
  for (let i = 0; i < segments; i++) {
    const a = ring(-1, i), b = ring(-1, i + 1), c = ring(21, i + 1), d = ring(21, i);
    points.push(...a, ...b, ...c, ...a, ...c, ...d, ...a, ...[-1, 10, 10], ...b, ...d, ...c, ...[21, 10, 10]);
  }
  return Float64Array.from(points);
}
for (const diameter of [5, 10]) for (const mode of ['auto', 'full']) {
  Deno.test(`project negatives: ${diameter} mm cut-created bore retains ${mode} small-hole policy`, async () => {
    const r = await cli(await fixture({ upright: true, cutters: [{ positions: cylinder(diameter) }] }), ['--object', '1', '--mode', mode]);
    assert(diameter === 10 && mode === 'auto' ? writtenUnprintable(r) : r.code === 0, r.err.join('\n'));
    const o = r.result.objects[0];
    assert(o.stats.smallHoleRegions === (diameter === 5 ? 1 : 0), 'cut-created bore misclassified');
    assert((o.triangles === 0) === (diameter === 5), 'small bore filled or larger cavity lost supports');
  });
}

Deno.test('project negatives: plate sequence overrides project sequence in both directions', async () => {
  const allowed = await fixture({ cutters: [cavity()], sequence: 'by object', plateSequence: 'by layer' });
  const r = await cli(allowed);
  assert(r.code === 0 && r.result.objects.length === 2 && r.result.objects[0].supportObject
    && !r.result.objects[1].supportObject, r.err.join('\n'));
  const zip = new ProjectZip(r.fs.get(r.result.output));
  equal(await zip.read(SETTINGS), await new ProjectZip(allowed).read(SETTINGS), 'saved sequence changed');
  assert(metadata(child(xmlTree(await zip.text(CONFIG)), 'plate')).print_sequence === 'by layer', 'plate override changed');
  for (const sequence of [{ sequence: 'by layer', plateSequence: 'by object' }, { sequence: 'by object' }]) {
    const source = await fixture({ cutters: [cavity()], ...sequence });
    const check = await cli(source, ['--check']), batch = await cli(source), explicit = await cli(source, ['--object', '1']);
    assert(check.code === 0 && check.result.objectResults[0].status === 'compatible' && check.fs.size === 1, check.err.join('\n'));
    assert(batch.code === 0 && batch.result.objectResults[0].status === 'processed', batch.err.join('\n'));
    assert(explicit.code === 0 && explicit.result.objectResults.length === 1, explicit.err.join('\n'));
    const saved = new ProjectZip(explicit.fs.get(explicit.result.output));
    assert(!nodeText(await saved.text(CONFIG), '10').includes('negative_part'), 'sequential cutters remain active');
    equal(await saved.read(SETTINGS), await new ProjectZip(source).read(SETTINGS), 'sequence rewritten');
  }
});

for (const [label, options, reason] of [
  ['open body', { positions: block(0, 20, 0, 20, 0, 20).slice(0, 90), cutters: [cavity()] }, 'closed solid'],
  ['open cutter', { cutters: [{ positions: cavity().positions.slice(0, 72) }] }, 'fully subtracted'],
  ['partial cut', { cutters: [cavity(), { positions: cavity().positions.slice(0, 72) }] }, 'fully subtracted'],
  ['missing cutter', { cutters: [{ positions: null }] }, 'missing'],
  ['empty cutter', { cutters: [{ positions: new Float32Array() }] }, 'cutter'],
  ['whole body', { cutters: [{ positions: block(-1, 21, -1, 21, -1, 21) }] }, 'entire printable mesh'],
]) Deno.test(`project negatives: ${label} never falls back; check/batch/explicit failures`, async () => {
  const source = await fixture({ ...options, upright: true });
  const checked = await cli(source, ['--check']);
  assert(checked.code === 1 && checked.fs.size === 1 && checked.result.objectResults[0].status === 'incompatible'
    && checked.result.objectResults[0].reason.includes(reason), checked.out.join('\n'));
  assert(checked.result.objectResults[1].status === 'compatible', 'check did not continue');
  const batch = await cli(source);
  assert(batch.code === 0 && batch.result.objectResults[0].status === 'skipped'
    && batch.result.objects.map((o) => o.number).join() === '2', batch.err.join('\n'));
  const output = new ProjectZip(batch.fs.get(batch.result.output)), original = new ProjectZip(source);
  for (const name of [ROOT, CONFIG]) assert(nodeText(await output.text(name), '10', name === ROOT)
    === nodeText(await original.text(name), '10', name === ROOT), 'skipped object changed');
  for (const flags of [['--object', '1'], ['--plate', '1']]) {
    const r = await cli(source, flags);
    assert(r.code === 1 && r.fs.size === 1 && !r.result?.outputWritten, `failed selection published: ${flags}`);
  }
  for (const flag of ['--list-objects', '--list-plates']) {
    const listing = await cli(source, [flag]);
    assert(listing.code === 0 && listing.fs.size === 1, 'listing attempted geometry validation');
  }
});

Deno.test('project negatives: strict adapter rejects exceptions, incomplete and invalid results', async () => {
  const model = { positions: block(0, 20, 0, 20, 0, 20), extras: [{ kind: 'negative', ...cavity() }] };
  const good = { positions: model.positions, cut: 1, uncut: 0, why: null };
  for (const cut of [
    () => { throw new Error('boolean exception'); },
    () => ({ ...good, why: 'load' }), () => ({ ...good, uncut: 1 }), () => ({ ...good, cut: 0 }),
    () => ({ ...good, positions: new Float32Array() }), () => ({ ...good, positions: new Float32Array(8) }),
    () => ({ ...good, positions: new Float32Array(9).fill(NaN) }),
    () => ({ ...good, positions: new Float32Array(9).fill(Infinity) }),
  ]) {
    let failed = false;
    try { await subtractProjectNegatives(model, 1, cut); } catch { failed = true; }
    assert(failed, 'accepted an unsafe fallback');
  }
  let invoked = false;
  try { await subtractProjectNegatives(model, 2, () => { invoked = true; return good; }); } catch { /* expected */ }
  assert(!invoked, 'missing occurrence not detected before subtraction');
  const positions = new Float64Array(model.positions);
  assert(await subtractProjectNegatives({ positions, extras: [] }, 0, () => { throw new Error('must bypass'); }) === positions,
    'non-negative geometry changed');
});

Deno.test('project negatives: native-support override affects only selected original object', async () => {
  const source = await fixture({ cutters: [cavity()] });
  const r = await cli(source, ['--object', '1', '--disable-native-supports']);
  assert(r.code === 0, r.err.join('\n'));
  const cfg = xmlTree(await new ProjectZip(r.fs.get(r.result.output)).text(CONFIG));
  const selected = children(cfg, 'object').find((o) => o.attrs.id === '10');
  assert(metadata(selected).enable_support === '0', 'selected native supports not disabled');
  assert(nodeText(await new ProjectZip(source).text(CONFIG), '20')
    === nodeText(await new ProjectZip(r.fs.get(r.result.output)).text(CONFIG), '20'), 'unselected native supports changed');
  assert(children(selected, 'part').some((p) => p.attrs.subtype === 'negative_part'), 'cutter metadata lost');
});

Deno.test('project negatives resume: interruption/final-write failure reuse completed subtractions; output equals fresh', () => diskProject(async ({ dir, call }) => {
  const interrupted = await call(['--resume'], (c) => ({ ...c, load: (n) => {
    if (n === 2) throw new Error('interrupted'); return c.load(n);
  } }));
  assert(interrupted.code === 1 && interrupted.saved.join() === '1', 'negative object not checkpointed');
  // If subtraction runs again it fails: compatible checkpoints must bypass WASM.
  setManifoldWasm(new Uint8Array([0]));
  try {
    const writeFailed = await call(['--resume'], (c) => c, () => { throw new Error('output unavailable'); });
    assert(writeFailed.code === 1 && writeFailed.hits.join() === '1' && writeFailed.saved.join() === '2', 'subtraction was repeated');
    const resumed = await call(['--resume', '-o', `${dir}/resumed.3mf`]);
    assert(writtenUnprintable(resumed) && resumed.hits.join() === '1,2' && !resumed.saved.length, resumed.err.join('\n'));
  } finally { setManifoldWasm(null); }
  const fresh = await call(['-o', `${dir}/fresh.3mf`]);
  assert(writtenUnprintable(fresh), fresh.err.join('\n'));
  const a = new ProjectZip(await Deno.readFile(`${dir}/resumed.3mf`)), b = new ProjectZip(await Deno.readFile(`${dir}/fresh.3mf`));
  for (const name of a.entries.keys()) {
    if ([ROOT, SUPPORTS].includes(name)) assert(normalizedXML(await a.text(name)) === normalizedXML(await b.text(name)), `resume changed ${name}`);
    else equal(await a.read(name), await b.read(name), `resume changed ${name}`);
  }
}, { cutters: [cavity()], upright: true }));

Deno.test('project negatives resume: partially cut objects are retried, never checkpointed', () => diskProject(async ({ call }) => {
  const failed = await call(['--resume'], (c) => c, () => { throw new Error('output unavailable'); });
  assert(failed.code === 1 && failed.saved.join() === '2', 'failed subtraction cached');
  const resumed = await call(['--resume']);
  assert(resumed.code === 0 && resumed.hits.join() === '2' && !resumed.saved.length
    && resumed.result.objectResults[0].status === 'skipped', resumed.err.join('\n'));
}, { cutters: [cavity(), { positions: cavity().positions.slice(0, 72) }] }));

for (const [label, member, change] of [
  ['orphan metadata', CONFIG, (s) => s.replace('<part id="2" subtype="negative_part">', '<part id="99" subtype="negative_part">')],
  ['ambiguous role', CONFIG, (s) => s.replace('</object>', '<part id="2" subtype="normal_part"/></object>')],
  ['invalid cutter vertex', '3D/Objects/cutter0.model', (s) => s.replace(/x="[^"]*"/, 'x="NaN"')],
  ['missing cutter resource', '3D/Objects/cutter0.model', (s) => s.replace('<object id="2"', '<object id="99"')],
]) Deno.test(`project negatives: ${label} cannot lose a declared cutter`, async () => {
  const zip = new ProjectZip(await fixture({ cutters: [cavity()] }));
  const source = new Uint8Array(await (await zip.patch(new Map([[member, change(await zip.text(member))]]))).arrayBuffer());
  const checked = await cli(source, ['--check']), generated = await cli(source, ['--object', '1']);
  assert(checked.code === 1 && checked.result.objectResults[0].status === 'incompatible', checked.out.join('\n'));
  assert(generated.code === 1 && generated.fs.size === 1, 'generated without declared cutter');
});

Deno.test('project negatives resume: source and generation settings invalidate successful cut results', async () => {
  for (const change of ['source', 'settings']) await diskProject(async ({ input, source, call }) => {
    const first = await call(['--resume'], (c) => c, () => { throw new Error('output unavailable'); });
    assert(first.code === 1 && first.saved.join() === '1,2', 'setup failed');
    if (change === 'source') {
      const zip = new ProjectZip(source), name = '3D/Objects/cutter0.model';
      await Deno.writeFile(input, new Uint8Array(await (await zip.patch(new Map([[name,
        (await zip.text(name)).replaceAll('z="12"', 'z="14"')]]))).arrayBuffer()));
    }
    const r = await call(['--resume', ...(change === 'settings' ? ['--mode', 'full'] : [])]);
    assert(writtenUnprintable(r) && !r.hits.length && r.saved.join() === '1,2', `${change}: reused stale subtraction`);
  }, { cutters: [cavity()], upright: true });
});


for (const mode of ['auto', 'full']) for (const mirror of [false, true]) {
  Deno.test(`project sequential: ${mode}, mirror ${mirror} preserves painted bodies, pose, plates and unselected objects`, async () => {
    const source = await fixture({ upright: true, mirror, sequence: 'by object', cutters: [cavity()] });
    const r = await cli(source, ['--object', '1', '--mode', mode, '--disable-native-supports']);
    assert(r.code === 0 && r.result.objects[0].triangles > 0, r.err.join('\n'));
    const original = new ProjectZip(source), saved = new ProjectZip(r.fs.get(r.result.output));
    const root = xmlTree(await saved.text(ROOT)), cfg = xmlTree(await saved.text(CONFIG));
    const oldRoot = xmlTree(await original.text(ROOT));
    assert(JSON.stringify(child(root, 'build').attrs) === JSON.stringify(child(oldRoot, 'build').attrs));
    equal(bytes((await saved.text(ROOT)).slice(child(root,'build').start,child(root,'build').end)),
      bytes((await original.text(ROOT)).slice(child(oldRoot,'build').start,child(oldRoot,'build').end)), 'build order/pose changed');
    const own = children(cfg, 'object').find(o => o.attrs.id === '10');
    assert(children(own, 'part').length === 2 && children(own, 'part').every(p => p.attrs.subtype === 'normal_part'), 'cutters active or body/fin missing');
    assert(metadata(own).enable_support === '0' && children(own, 'part').every(p => metadata(p).enable_support !== '1'), 'native supports not disabled');
    assert(r.result.objects[0].supportObject === null && children(child(root,'build'),'item').length === 2, 'new sequential object added');
    for (const name of [ROOT, CONFIG]) assert(nodeText(await original.text(name),'20',name===ROOT) === nodeText(await saved.text(name),'20',name===ROOT), 'unselected object changed');
    for (const name of ['3D/Objects/a.model','3D/Objects/b.model','3D/Objects/cutter0.model',SETTINGS,'Auxiliaries/私有.bin']) {
      const a=original.entries.get(name), b=saved.entries.get(name);
      equal(original.bytes.subarray(a.offset,a.end),saved.bytes.subarray(b.offset,b.end),`original member changed: ${name}`);
    }
    const baked = await bakeProjectObject(source);
    const expected = computeFins(baked.analysisPositions, optionsFromDialog({mode, layerHeight:0.16, nozzle:0.4}));
    assert(r.result.objects[0].triangles === expected.triangles.length/9, 'generation did not use the original analysis mesh');
    const members = new Map(await Promise.all([...saved.entries.keys()].map(async n=>[n,await saved.read(n)])));
    const model = readThreeMFParts(members,{buildIndex:0,doublePrecision:true,outwardWinding:true,withComponents:true}).objects[0];
    assert(model.extras.length===0 && model.components.length===2, 'active cuts remain');
    const body=model.components[0], fin=model.components[1];
    equal(body.positions,baked.parts[0].positions,'baked body moved');
    const paints = Array.from({length:body.source.indices.length/3},(_,i)=>body.source.triangleAttributes[i]??{});
    assert(JSON.stringify(paints)===JSON.stringify(baked.parts[0].triangleAttributes),'surviving paint changed');
    const offset=[expected.offset.x,expected.offset.y,expected.offset.z];
    for(let j=0;j<fin.positions.length;j++) assertClose(fin.positions[j],expected.triangles[j]-offset[j%3],4e-5,`fin ${j}`);
    const warnings=r.result.objectResults[0].warnings.join(' ');
    assert(warnings.includes('may differ') && warnings.includes('manually correct') && warnings.includes('no longer independently editable') && warnings.includes('weld'),warnings);
    const mapping=JSON.parse(await saved.text('Metadata/support_fins_project.json')).bakedObjects[0];
    assert(mapping.number===1 && mapping.parts.length===1 && mapping.parts[0].source.route.join()==='0','source mapping lost');
    assert(saved.entries.has(mapping.parts[0].path) && mapping.materialPolicy==='base-material-on-cuts','conversion manifest incomplete');
  });
}

for (const mode of ['auto','full']) Deno.test(`project sequential: ${mode} zero-fin small holes keep editable source`, async()=>{
  const source=await fixture({upright:true,sequence:'by object',cutters:[{positions:cylinder(5)}]});
  const r=await cli(source,['--object','1','--mode',mode]);
  assert(r.code===0 && r.result.objectResults[0].status==='no_supports',r.err.join('\n'));
  const a=new ProjectZip(source), b=new ProjectZip(r.fs.get(r.result.output));
  assert(![...b.entries.keys()].some(n=>n.includes('/converted-')),'zero-fin object baked');
  for(const name of [ROOT,CONFIG]) assert(nodeText(await a.text(name),'10',name===ROOT)===nodeText(await b.text(name),'10',name===ROOT),'zero-fin source changed');
  assert(!r.result.objectResults[0].warnings.some(w=>w.includes('were baked')),'zero-fin conversion claimed');
});

Deno.test('project sequential: check validates conversion/serialization but listings do not load invalid paint',async()=>{
  const source=await fixture({sequence:'by object',cutters:[cavity()]});
  const zip=new ProjectZip(source);
  const bad=new Uint8Array(await (await zip.patch(new Map([['3D/Objects/a.model',(await zip.text('3D/Objects/a.model')).replace('paint_color="4"','paint_color="broken"')]]))).arrayBuffer());
  for(const flag of ['--list-objects','--list-plates']) assert((await cli(bad,[flag])).code===0,'listing tried conversion');
  const checked=await cli(bad,['--check']);
  assert(checked.code===1 && checked.fs.size===1 && checked.result.objectResults[0].status==='incompatible',checked.out.join('\n'));
  const batch=await cli(bad), explicit=await cli(bad,['--object','1']);
  assert(batch.code===0 && batch.result.objectResults[0].status==='skipped','bad conversion was not skipped');
  assert(explicit.code===1 && explicit.fs.size===1,'explicit failure published output');
  const out=new ProjectZip(batch.fs.get(batch.result.output));
  assert(nodeText(await out.text(ROOT),'10',true)===nodeText(await zip.text(ROOT),'10',true),'failed object partially replaced');
});

Deno.test('project sequential resume: complete painted conversions survive interruption and final-write failure',()=>diskProject(async({dir,call})=>{
  const stop=await call(['--resume'],c=>({...c,load:n=>{if(n===2)throw new Error('stop');return c.load(n);}}));
  assert(stop.code===1 && stop.saved.join()==='1','converted object not checkpointed');
  // Prevent subtraction/remapping from succeeding if resume accidentally calls it.
  setManifoldWasm(new Uint8Array([0]));
  try {
    const fail=await call(['--resume'],c=>c,()=>{throw new Error('final write failed');});
    assert(fail.code===1 && fail.hits.join()==='1' && fail.saved.join()==='2','conversion was recomputed or not retained');
    const done=await call(['--resume','-o',`${dir}/resumed.3mf`]);
    assert(done.code===0 && done.hits.join()==='1,2' && !done.saved.length,done.err.join('\n'));
    assert(done.result.objectResults[0].warnings.some(w=>w.includes('may differ')),'resume lost material warning');
  } finally { setManifoldWasm(null); }
  const fresh=await call(['-o',`${dir}/fresh.3mf`]); assert(fresh.code===0,fresh.err.join('\n'));
  const a=new ProjectZip(await Deno.readFile(`${dir}/resumed.3mf`)),b=new ProjectZip(await Deno.readFile(`${dir}/fresh.3mf`));
  assert([...a.entries.keys()].join() === [...b.entries.keys()].join(),'resumed members differ');
  for(const name of a.entries.keys()) {
    if([ROOT,SUPPORTS].includes(name)) assert(normalizedXML(await a.text(name))===normalizedXML(await b.text(name)),`resumed XML differs ${name}`);
    else equal(await a.read(name),await b.read(name),`resumed content differs ${name}`);
  }
},{sequence:'by object',cutters:[cavity()]}));

Deno.test('project sequential resume: failed painting conversion never becomes a completed checkpoint',()=>diskProject(async({input,source,call})=>{
  const zip=new ProjectZip(source),name='3D/Objects/a.model';
  await Deno.writeFile(input,new Uint8Array(await (await zip.patch(new Map([[name,
    (await zip.text(name)).replace('paint_color="4"','paint_color="broken"')]]))).arrayBuffer()));
  const failed=await call(['--resume'],c=>c,()=>{throw new Error('final write failed');});
  assert(failed.code===1 && failed.saved.join()==='2','failed conversion cached');
  const resumed=await call(['--resume']);
  assert(resumed.code===0 && resumed.hits.join()==='2' && !resumed.saved.length &&
    resumed.result.objectResults[0].status==='skipped','failed conversion was reused');
},{sequence:'by object',cutters:[cavity()]}));


async function paintedProject(options={}, edit=()=>{}) {
  const {members}=bakeFixture({transform:'1 0 0 0 0.7071067811865476 0.7071067811865476 0 -0.7071067811865476 0.7071067811865476 60 60 0',
    material:true,second:true,cutters:[block(2,8,-1,8,2,8)],...options});
  members.set(SETTINGS,bytes(JSON.stringify({print_sequence:'by object',nozzle_diameter:['0.4'],filament_colour:['#FFFFFF','#FFFFFF'],
    layer_height:'0.2',initial_layer_print_height:'0.24',wall_filament:'0',sparse_infill_filament:'2',solid_infill_filament:'0'})));
  members.set(CONFIG,bytes(new TextDecoder().decode(members.get(CONFIG)).replace('</config>',
    '<plate><metadata key="plater_id" value="1"/><metadata key="print_sequence" value="by object"/>'+
    '<model_instance><metadata key="object_id" value="100"/><metadata key="instance_id" value="0"/><metadata key="identify_id" value="100"/></model_instance></plate></config>')));
  members.set('[Content_Types].xml',bytes('<Types><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>'));
  edit(members);
  return new Uint8Array(await zipStore([...members].map(([name,data])=>({name,data}))).arrayBuffer());
}
Deno.test('project sequential: multipart equal-color slots, recursive annotations and material roles survive',async()=>{
  const source=await paintedProject(),r=await cli(source,['--mode','full']);
  assert(r.code===0 && r.result.objectResults[0].status==='processed',r.err.join('\n'));
  const saved=new ProjectZip(r.fs.get(r.result.output)), cfg=xmlTree(await saved.text(CONFIG));
  const own=child(cfg,'object'),parts=children(own,'part');
  assert(parts.length===3,'part boundaries flattened');
  assert(metadata(parts[0]).extruder==='2' && metadata(parts[1]).extruder==='1','equal-color slots conflated');
  assert(metadata(parts[0]).wall_filament==='1','part wall assignment lost');
  equal(await saved.read(SETTINGS),await new ProjectZip(source).read(SETTINGS),'project material roles changed');
  const expected=await bakeProjectObject(source);
  const members=new Map(await Promise.all([...saved.entries.keys()].map(async n=>[n,await saved.read(n)])));
  const decoded=readThreeMFParts(members,{buildIndex:0,doublePrecision:true,outwardWinding:true,withComponents:true}).objects[0];
  for(let i=0;i<2;i++) {
    const component=decoded.components[i],part=expected.parts[i];
    assert(component.source.attributes.pid===part.objectAttributes.pid,'base material reference lost');
    assert(JSON.stringify(component.source.properties)===JSON.stringify(part.properties),'material resources changed');
    const attributes=Array.from({length:component.source.indices.length/3},(_,i)=>component.source.triangleAttributes[i]??{});
    assert(JSON.stringify(attributes)===JSON.stringify(part.triangleAttributes),'colour/seam/support regions changed');
  }
  assert(expected.parts[0].triangleAttributes.some(a=>a.paint_color) && expected.parts[0].triangleAttributes.some(a=>a.paint_seam),'paint fixture ineffective');
});
Deno.test('project sequential: fully removed parts disappear while surviving materials remain independent',async()=>{
  const source=await paintedProject({cutters:[block(2,8,-1,8,2,8),block(19,26,-1,6,-1,6)]});
  const r=await cli(source,['--mode','full']);assert(r.code===0 && r.result.objects[0].triangles>0,r.err.join('\n'));
  const saved=new ProjectZip(r.fs.get(r.result.output));
  const parts=children(child(xmlTree(await saved.text(CONFIG)),'object'),'part');
  assert(parts.length===2 && metadata(parts[0]).extruder==='2','removed part retained or surviving assignment changed');
  assert(!parts.some(p=>p.attrs.subtype==='negative_part'),'active cutter retained');
});
Deno.test('project sequential: repeated component occurrences receive independent derived resources',async()=>{
  const source=await paintedProject({second:false},m=>{
    const original=new TextDecoder().decode(m.get(ROOT));
    m.set(ROOT,bytes(original.replace('</components>','<component objectid="1" p:path="/3D/Objects/body.model" transform="1 0 0 0 1 0 0 0 1 25 0 0"/></components>')));
  });
  const r=await cli(source,['--mode','full']);assert(r.code===0 && r.result.objects[0].triangles>0,r.err.join('\n'));
  const saved=new ProjectZip(r.fs.get(r.result.output)),root=xmlTree(await saved.text(ROOT));
  const components=children(child(child(child(root,'resources'),'object'),'components'),'component');
  assert(components.length===3 && new Set(components.map(c=>c.attrs.objectid)).size===3,'occurrences or fins merged');
  assert(components.slice(0,2).every(c=>c.attrs['p:path'].includes('/converted-')),'original body left active');
});
for(const [label,edit] of [
 ['variable profile',m=>m.set('Metadata/layer_heights_profile.txt',bytes('object_id=1|0;0.2;5;0.1'))],
 ['modifier',m=>m.set(CONFIG,bytes(new TextDecoder().decode(m.get(CONFIG)).replace('normal_part','modifier_part')))],
 ['missing roles',m=>{const x=JSON.parse(new TextDecoder().decode(m.get(SETTINGS)));delete x.sparse_infill_filament;m.set(SETTINGS,bytes(JSON.stringify(x)));}],
]) Deno.test(`project sequential: ${label} fails even with a fin layer override`,async()=>{
 const source=await paintedProject({},edit);
 for(const flags of [[],['--object','1'],['--check']]) {
  const r=await cli(source,[...flags,'--layer-height','0.2']);
  assert(r.code===1 && r.fs.size===1,'incompatible conversion published output');
 }
});

for (const zero of [false, true]) Deno.test(`project sequential: stale assembly/cut editing metadata, zero fins ${zero}`, async () => {
  const source = new ProjectZip(await fixture({ upright: true, sequence: 'by object',
    cutters: [zero ? { positions: cylinder(5) } : cavity()] }));
  const rootText = await source.text(ROOT), root = xmlTree(rootText), build = child(root, 'build');
  const [first, second] = children(build, 'item').map(n => rootText.slice(n.start, n.end));
  // An unselected shared instance changes build ordinals but not Bambu's
  // first-occurrence object ordinal used by cut_information.xml.
  const assembly = '<assemble><assemble_item object_id="10" instance_id="0" transform="1 0 0 0 1 0 0 0 1 30 0 0"/>' +
    '<assemble_item object_id="10" volume_id="0" transform="1 0 0 0 1 0 0 0 1 2 3 4"/>' +
    '<assemble_item object_id="10" volume_id="1" transform="1 0 0 0 1 0 0 0 1 9 8 7"/>' +
    '<assemble_item object_id="20" volume_id="0" transform="1 0 0 0 1 0 0 0 1 6 5 4"/></assemble>';
  const cuts = '<objects><object id="1"><cut_id id="4" check_sum="1" connectors_cnt="0"/></object>' +
    '<object id="2"><cut_id id="7" check_sum="1" connectors_cnt="1"/><connectors>' +
    '<connector volume_id="0" type="1" r_tolerance="0.1" h_tolerance="0.1"/></connectors></object></objects>';
  const input = new Uint8Array(await (await source.patch(new Map([
    [ROOT, editXML(rootText, [[build.open, build.close, second + second + first]])],
    [CONFIG, (await source.text(CONFIG)).replace('<assemble/>', assembly)],
    ['Metadata/cut_information.xml', cuts],
  ]))).arrayBuffer());
  const checked = await cli(input, ['--object', '3', '--check']);
  assert(checked.code === 0 && checked.fs.size === 1, checked.err.join('\n'));
  const r = await cli(input, ['--object', '3']); assert(r.code === 0, r.err.join('\n'));
  const out = new ProjectZip(r.fs.get(r.result.output));
  const config = xmlTree(await out.text(CONFIG)), original = xmlTree(assembly);
  const entries = children(child(config, 'assemble'), 'assemble_item');
  assert(entries.some(n => n.attrs.object_id === '10' && n.attrs.instance_id === '0'), 'object assembly placement removed');
  assert(JSON.stringify(entries.find(n => n.attrs.object_id === '20').attrs) === JSON.stringify(original.children.at(-1).attrs), 'unselected assembly transform changed');
  assert(entries.filter(n => n.attrs.object_id === '10' && 'volume_id' in n.attrs).length === (zero ? 2 : 0), 'stale volume transforms retained or editable object altered');
  const cutXML = await out.text('Metadata/cut_information.xml'), cutRecords = children(xmlTree(cutXML), 'object');
  assert(cutRecords.map(n => n.attrs.id).join() === (zero ? '1,2' : '1'), 'wrong cut-editing object removed');
  if (zero) assert(cutXML === cuts, 'zero-fin cut metadata changed');
});

Deno.test('project: each object\'s fins take its pose in the Assemble view (#610)', async () => {
  const source = new ProjectZip(await fixture());
  const pose = (id, x, end = ' offset="0 0 0"/>') => `<assemble_item object_id="${id}" instance_id="0" transform="1 0 0 0 1 0 0 0 1 ${x} 2 3"${end}`;
  const volume = '<assemble_item object_id="10" volume_id="0" transform="1 0 0 0 1 0 0 0 1 2 3 4"/>';
  const input = new Uint8Array(await (await source.patch(new Map([[CONFIG, (await source.text(CONFIG))
    .replace('<assemble/>', `<assemble>${pose(10, 306)}${volume}${pose(20, -40)}</assemble>`)]]))).arrayBuffer());
  const r = await cli(input); assert(r.code === 0, r.err.join('\n'));
  const text = await new ProjectZip(r.fs.get(r.result.output)).text(CONFIG), config = xmlTree(text);
  const id = (n) => children(config, 'object').find((o) => metadata(o).name === `Part ${n} supports`).attrs.id;
  // where in the pose is the site's test (tests/browser_project_3mf.test.js)
  const added = (n) => text.match(new RegExp(`<assemble_item object_id="${id(n)}" instance_id="0" transform="1 0 0 0 1 0 0 0 1 [^"]*" offset="0 0 0"/>`))?.[0];
  assert(added(10) && added(20) && text.includes(`<assemble>${pose(10, 306)}${added(10)}${volume}${pose(20, -40)}${added(20)}</assemble>`),
    text.slice(text.indexOf('<assemble>')));
});

Deno.test('project sequential: malformed cut-editing manifest fails without output; listings stay lightweight', async () => {
  const source = new ProjectZip(await fixture({ sequence: 'by object', cutters: [cavity()] }));
  const input = new Uint8Array(await (await source.patch(new Map([['Metadata/cut_information.xml', '<broken>']]))).arrayBuffer());
  assert((await cli(input, ['--list-objects'])).code === 0);
  for (const flags of [['--check'], ['--object', '1']]) {
    const r = await cli(input, flags); assert(r.code === 1 && r.fs.size === 1, 'invalid editing manifest published');
  }
});
