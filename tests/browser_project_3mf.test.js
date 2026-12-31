// "3MF (Keep project)": fins put back into the slicer project the part came from
// (web/threemf/project.js). The writer is the command line's, tested in
// plugins/cli/tests/project.test.js; this pins what the page gives it.
import { analyze, assert, assertClose, block, buildTopology, fins, WEB } from './_util.js';

const { keepProject, offPlate, projectTarget } = await import(`${WEB}threemf/project.js`);
const { meshXML, strandedFrom, writeThreeMF, ...threemf } = await import(`${WEB}threemf.js`);
const readThreeMF = (bytes) => threemf.readThreeMF(bytes, { withBuildIndex: true });   // as ui/io.js does
const { ProjectZip } = await import(`${WEB}threemf/projectzip.js`);
const { child, children, metadata, xmlTree } = await import(`${WEB}threemf/projectxml.js`);
const { zipDeflate } = await import(`${WEB}zip.js`);

const CORE = 'http://schemas.microsoft.com/3dmanufacturing/core/2015/02';
const PROD = 'http://schemas.microsoft.com/3dmanufacturing/production/2015/06';
const triples = (flat) => Array.from({ length: flat.length / 3 }, (_, i) => Array.from(flat.slice(i * 3, i * 3 + 3)));
const join = (...b) => new Float32Array(b.flatMap((x) => [...x]));
const table = join(block(0, 30, 0, 8, 0, 50), block(0, 30, 8, 23, 44, 50));     // an arm over the plate
const shelf = join(block(0, 30, 0, 30, 0, 5), block(0, 30, 0, 6, 5, 40), block(0, 30, 6, 30, 35, 40));  // over its own base

/** A Bambu project of two objects (ids 10 and 20, on a plate each), both with supports on. */
async function project({ shape = table, sequence = 'by layer', z = 0, copies = 1, negative = null, turn = '1 0 0 0 1 0 0 0 1', printable = 1, assemble = '' } = {}) {
  const obj = (id, extra = '') => `<object id="${id}" type="model"><components><component objectid="1" p:path="/3D/Objects/o${id}.model"/>${extra}</components></object>`;
  const mesh = (id, tris) => `<object id="${id}" type="model">${meshXML(triples(tris))}</object>`;
  const model = (objects) => `<model unit="millimeter" xmlns="${CORE}" xmlns:p="${PROD}"><resources>${objects}</resources><build/></model>`;
  const cfg = (id, extra = '') => `<object id="${id}"><metadata key="name" value="Part ${id}"/><metadata key="extruder" value="2"/>`
    + `<metadata key="enable_support" value="1"/><part id="1" subtype="normal_part"><metadata key="name" value="body"/></part>${extra}</object>`;
  const plate = (n, id, k = 1) => `<plate><metadata key="plater_id" value="${n}"/>` + Array.from({ length: k }, (_, i) =>
    `<model_instance><metadata key="object_id" value="${id}"/><metadata key="instance_id" value="${i}"/></model_instance>`).join('') + '</plate>';
  const at = (id, x) => `<item objectid="${id}" transform="${turn} ${x} 60 ${z}" printable="${printable}"/>`;
  return new Uint8Array(await (await zipDeflate([
    { name: '3D/3dmodel.model', data: `<model unit="millimeter" xmlns="${CORE}" xmlns:p="${PROD}"><resources>`
      + `${obj(10, negative ? '<component objectid="2" p:path="/3D/Objects/o10.model"/>' : '')}${obj(20)}</resources><build>`
      + `${at(20, 300)}${Array.from({ length: copies }, (_, i) => at(10, 50 + 60 * i)).join('')}` + '</build></model>' },
    { name: '3D/Objects/o10.model', data: model(mesh(1, shape) + (negative ? mesh(2, negative) : '')) },
    { name: '3D/Objects/o20.model', data: model(mesh(1, block(0, 10, 0, 10, 0, 10))) },
    { name: 'Metadata/model_settings.config', data: `<config>${cfg(10, negative ? '<part id="2" subtype="negative_part"><metadata key="name" value="cut"/></part>' : '')}${cfg(20)}${plate(1, 10, copies)}${plate(2, 20)}${assemble}</config>` },
    { name: 'Metadata/project_settings.config', data: JSON.stringify({ enable_support: '1', print_sequence: sequence, filament_colour: ['#FFF', '#000'], printer_model: 'Bambu Lab A1' }) },
    { name: 'Metadata/plate_1.gcode', data: 'an old toolpath' },
    { name: 'Auxiliaries/note.txt', data: 'keep me' },
    { name: '[Content_Types].xml', data: '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>' },
    { name: '_rels/.rels', data: '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>' },
  ])).arrayBuffer());
}

/** What the page has for an imported object: centred on the origin, seated, Auto's fins. */
function onPage(object) {
  const lo = [0, 1, 2].map((k) => object.bbox.lo[k]), hi = [0, 1, 2].map((k) => object.bbox.hi[k]);
  const centre = lo.map((v, k) => (v + hi[k]) / 2), rot = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const topo = buildTopology({ getAttribute: (k) => k === 'position' ? { array: object.positions.map((v, i) => v - centre[i % 3]) } : null });
  const res = analyze(topo, 45, rot), built = fins.buildFins(topo, res, rot, { mode: 'auto', bedPad: true, layerHeight: 0.2 });
  return { centre, offset: res.offset, tris: [...built.triangles, ...(built.padTriangles ?? [])] };
}

async function kept(options) {
  const bytes = await project(options), { objects } = await readThreeMF(bytes);
  const o = objects.find((x) => x.name === 'Part 10'), page = onPage(o);
  const negatives = o.extras.filter((e) => e.kind === 'negative').map((e) => e.positions);
  const r = await keepProject(bytes, { index: o.buildIndex, parts: [{ triangles: page.tris }], offset: page.offset, centre: page.centre, negatives });
  const zip = new ProjectZip(new Uint8Array(await r.blob.arrayBuffer()));
  const config = xmlTree(await zip.text('Metadata/model_settings.config'));
  const named = (name) => children(config, 'object').find((x) => metadata(x).name === name);
  return { ...r, bytes, page, before: new ProjectZip(bytes), zip, config, named, root: xmlTree(await zip.text('3D/3dmodel.model')) };
}

Deno.test('keep project: the reader says where in the project each object is', async () => {
  const { objects } = await readThreeMF(await project());
  assert(objects.map((o) => `${o.name}@${o.buildIndex}`).join() === 'Part 20@0,Part 10@1', JSON.stringify(objects.map((o) => o.buildIndex)));
});

Deno.test('keep project: offered only where it can work, with the reason when not', async () => {
  const why = async (options, index = 1) => (await projectTarget(await project(options), index))?.why;
  assert(await why() === null, 'an ordinary project object');
  assert(await why({}, null) === 'several', 'merged objects');
  assert(await why({ copies: 2 }) === 'copies', 'one object placed twice');
  assert(await why({ sequence: 'by object', negative: block(5, 10, 0, 8, 5, 10) }) === 'cutters', 'by object with a negative part');
  assert(await why({ negative: block(5, 10, 0, 8, 5, 10) }) === null, 'a negative part, all at once');
  assert(await why({ printable: 0 }) === 'hidden', 'set not to print');
  assert(await why({}, 7) === 'other', 'no such object');
  const plain = new Uint8Array(await (await writeThreeMF(triples(table), [], 'p')).arrayBuffer());
  assert(await projectTarget(plain, 0) === null, 'a plain 3MF is no project');
  assert(await projectTarget(new Uint8Array(40), 0) === null, 'junk is no project');
  const { zip } = await kept();
  assert((await projectTarget(zip.bytes, 1)).why === 'finned', 'a project that has our fins');
});

Deno.test('keep project: slicer supports go off for the finned object alone', async () => {
  const { zip, before, named } = await kept();
  assert(metadata(named('Part 10')).enable_support === '0', 'still on for the finned object');
  assert(metadata(named('Part 20')).enable_support === '1', 'the other object lost its supports');
  assert(metadata(named('Part 10 supports')).enable_support === '0', 'the fins would get supports');
  const settings = 'Metadata/project_settings.config';
  assert(await zip.text(settings) === await before.text(settings), 'the project settings changed');
});

Deno.test('keep project: the fins stand where the part does, on its plate and filament; the rest is untouched', async () => {
  const { zip, before, named, root, config, page, joined, apart } = await kept();
  assert(joined === null && !apart, `joined ${joined}, apart ${apart}`);
  const supports = named('Part 10 supports'), item = children(child(root, 'build'), 'item').at(-1);
  assert(item.attrs.objectid === supports.attrs.id && metadata(supports).extruder === '2', 'not its own object on filament 2');
  const plates = children(config, 'plate').map((p) => children(p, 'model_instance').map((i) => metadata(i).object_id));
  assert(plates[0].join() === `10,${supports.attrs.id}` && plates[1].join() === '20', JSON.stringify(plates));
  const back = (await readThreeMF(zip.bytes)).objects.find((o) => o.name === 'Part 10 supports');
  page.tris.reduce((b, p) => b.map((v, k) => k < 3 ? Math.min(v, p[k]) : Math.max(v, p[k - 3])), [1e9, 1e9, 1e9, -1e9, -1e9, -1e9])
    .forEach((v, k) => assertClose([...back.bbox.lo, ...back.bbox.hi][k], v - page.offset[['x', 'y', 'z'][k % 3]] + page.centre[k % 3], 1e-3, `side ${k}`));
  assertClose(back.bbox.lo[2], 0, 1e-3, 'fins off the plate');
  for (const name of ['3D/Objects/o10.model', '3D/Objects/o20.model', 'Auxiliaries/note.txt']) {
    assert(await zip.text(name) === await before.text(name), `${name} changed`);
  }
  assert(!zip.entries.has('Metadata/plate_1.gcode'), 'the old toolpath is not for this plate any more');
});

Deno.test('keep project: fins a slicer refuses as an object of their own join the part', async () => {
  const { page, joined, apart, named, root } = await kept({ shape: shelf });
  assert(strandedFrom(page.tris) !== Infinity, 'the case needs fins standing on the part');
  assert(joined === 'some' && !apart, `joined ${joined}, apart ${apart}`);
  const names = children(named('Part 10'), 'part').map((p) => metadata(p).name);
  assert(names.join() === 'body,Part 10 supports on part', names.join());
  const own = children(child(root, 'resources'), 'object').find((o) => o.attrs.id === '10');
  assert(children(child(own, 'components'), 'component').length === 2, 'no component places them');
});

Deno.test('keep project: printing by object makes the fins a part of the model', async () => {
  const { joined, named } = await kept({ sequence: 'by object' });
  assert(joined === 'all' && !named('Part 10 supports'), `joined ${joined}`);
});

Deno.test('keep project: fins a negative part would cut stay apart, and it says so', async () => {
  const { joined, apart } = await kept({ shape: shelf, negative: block(5, 25, 8, 28, 10, 34) });
  assert(joined === null && apart, `joined ${joined}, apart ${apart}`);
});

Deno.test('keep project: an object off the plate in its file, over or under it, is told from one on it', async () => {
  for (const [z, want] of [[0, false], [12, true], [-3, true]]) {
    const { objects } = await readThreeMF(await project({ z })), page = onPage(objects[1]);
    assert(offPlate(page.offset, page.centre) === want, `z ${z}`);
  }
});

Deno.test('keep project: fins line up with an object turned and sized in the project', async () => {
  // a quarter turn about Z at 1.5 times the size, on the plate
  const { page, named, zip } = await kept({ turn: '0 1.5 0 -1.5 0 0 0 0 1.5' });
  assert(named('Part 10 supports'), 'no supports object');
  const back = (await readThreeMF(zip.bytes)).objects, part = back.find((o) => o.name === 'Part 10'), sup = back.find((o) => o.name === 'Part 10 supports');
  assertClose(part.bbox.size[2], 75, 1e-3, 'the part is not sized');
  const lo = [0, 1, 2].map((k) => page.tris.reduce((m, p) => Math.min(m, p[k]), 1e9) - page.offset[['x', 'y', 'z'][k]] + page.centre[k]);
  lo.forEach((v, k) => assertClose(sup.bbox.lo[k], v, 1e-3, `side ${k}`));
});

// Bambu's Assemble view stands every object by a pose of its own, saved in <assemble>;
// one that isn't there is taken from the plate (#610).
const stale = '<assemble_item object_id="10" instance_id="0" transform="0 1 0 -1 0 0 0 0 1 306 -126 50" offset="1 2 3" />';
const around = '<assemble_item object_id="20" instance_id="0" transform="1 0 0 0 1 0 0 0 1 5 6 7" offset="0 0 0" />'
  + '<assemble_item object_id="10" volume_id="0" transform="0.82 0 0 0 0.82 0 0 0 0.82 0 0 0" />';

/** Where a slicer draws point `q` of object `id`'s mesh in its Assemble view, given that
 *  it moves a one-part object's origin to its mesh's centre, and scales a pose as the plate. */
const inAssembly = (pose, build, origin, q) => [0, 1, 2].map((k) => pose[9 + k] + [0, 1, 2].reduce((sum, axis) => {
  const length = (m) => Math.hypot(...m.slice(3 * axis, 3 * axis + 3));
  return sum + (q[axis] - origin[axis]) * pose[3 * axis + k] * length(build) / length(pose);
}, 0));
const numbers = (text) => text.split(' ').map(Number);

Deno.test('keep project: the fins stand with the model in the Assemble view (#610)', async () => {
  // a turned pose, saved before the object was sized to 0.82 and turned on the plate
  for (const turn of ['1 0 0 0 1 0 0 0 1', '0.82 0 0 0 0.82 0 0 0 0.82', '0 0.82 0 -0.82 0 0 0 0 0.82']) {
    const assemble = `<assemble>\n   ${stale}${around}\n  </assemble>`;
    const { zip, named, joined, root } = await kept({ assemble, turn });
    assert(joined === null, 'the case needs fins that are an object of their own');
    const id = named('Part 10 supports').attrs.id, text = await zip.text('Metadata/model_settings.config');
    const entry = text.match(new RegExp(`<assemble_item object_id="${id}"[^>]*>`))?.[0];
    assert(entry && text.includes(assemble.replace(stale, stale + entry)), `not one entry added, all others as they were: ${text.slice(text.indexOf('<assemble>'))}`);
    assert(/ instance_id="0" .* offset="1 2 3"\/>$/.test(entry), entry);
    const build = numbers(children(child(root, 'build'), 'item').at(-1).attrs.transform);
    const xyz = [...(await zip.text('3D/SupportFins/supports.model')).matchAll(/<vertex x="([^"]*)" y="([^"]*)" z="([^"]*)"/g)].map((m) => m.slice(1).map(Number));
    const centre = [0, 1, 2].map((k) => (Math.min(...xyz.map((v) => v[k])) + Math.max(...xyz.map((v) => v[k]))) / 2);
    assert(Math.hypot(...centre) > 5, 'the case needs fins off the middle of the model');
    const model = numbers(xmlTree(stale).attrs.transform), fins = numbers(xmlTree(entry).attrs.transform);
    for (const q of [[0, 0, 0], [40, 0, 0], [0, 40, 0], [0, 0, 40]]) {
      const want = inAssembly(model, build, [0, 0, 0], q);
      inAssembly(fins, build, centre, q).forEach((v, k) => assertClose(v, want[k], 1e-3, `turn ${turn}, point ${q}, side ${k}`));
    }
  }
});

Deno.test('keep project: fins of several parts take the model\'s pose as it is', async () => {
  // the slicer keeps the origin of an object of several parts
  const bytes = await project({ assemble: `<assemble>${stale}</assemble>` }), { objects } = await readThreeMF(bytes);
  const o = objects.find((x) => x.name === 'Part 10'), page = onPage(o), half = Math.floor(page.tris.length / 6) * 3;
  const r = await keepProject(bytes, { index: o.buildIndex, offset: page.offset, centre: page.centre,
    parts: [{ triangles: page.tris.slice(0, half), role: 'body' }, { triangles: page.tris.slice(half), role: 'tine' }] });
  const text = await new ProjectZip(new Uint8Array(await r.blob.arrayBuffer())).text('Metadata/model_settings.config');
  const poses = [...text.matchAll(/<assemble_item [^>]*transform="([^"]*)"/g)].map((m) => m[1]);
  assert(poses.length === 2 && poses[0] === poses[1], poses.join(' | '));
});

Deno.test('keep project: an Assemble pose that can\'t be read adds none and stops nothing', async () => {
  for (const transform of ['', '1 0 0', '0 0 0 0 0 0 0 0 0 1 2 3']) {
    const assemble = `<assemble><assemble_item object_id="10" instance_id="0" transform="${transform}"/></assemble>`;
    const { zip } = await kept({ assemble });
    assert((await zip.text('Metadata/model_settings.config')).includes(`${assemble}</config>`), transform);
  }
});

Deno.test('keep project: no Assemble pose saved for the model, none added for the fins', async () => {
  // the slicer takes both from the plate, where they are together
  for (const assemble of ['', '<assemble/>', `<assemble>${around}</assemble>`]) {
    const { zip, named } = await kept({ assemble });
    assert(named('Part 10 supports'), 'no supports object');
    const text = await zip.text('Metadata/model_settings.config');
    assert(text.includes(`${assemble}</config>`), `the assembly changed: ${assemble}`);
  }
});

Deno.test('keep project: fins that joined the model add nothing to the Assemble view', async () => {
  const assemble = `<assemble>${stale}${around}</assemble>`;
  const { zip, joined } = await kept({ sequence: 'by object', assemble });
  assert(joined === 'all' && (await zip.text('Metadata/model_settings.config')).includes(`${assemble}</config>`), `joined ${joined}`);
});
