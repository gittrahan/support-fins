import * as fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { openProjectCache } from '../project-cache.js';
import { assert } from '../../../tests/_util.js';
import { nominalContext, printabilityStats, supportPrintability } from '../../../web/fins/printability.js';
import { block } from '../../../tests/_util.js';
import { supportDiagnosticLine } from '../../shared/engine/report.js';
import { assertEquals } from 'jsr:@std/assert';

const data = { triangles: new Float32Array([0, 1 / 3, -2, 3, 4, 5, 6, 7, 8]),
  offset: { x: -12.25, y: 7, z: 0 }, stats: { fins: 1, nested: { count: 2 } } };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

async function temporary(fn) {
  const dir = await Deno.makeTempDir();
  try { await fn(dir); } finally { await Deno.remove(dir, { recursive: true }); }
}

function request(dir, changes = {}, warnings = []) {
  return { input: path.join(dir, 'part.3mf'), bytes: new Uint8Array([1, 2, 3]),
    selection: { objects: [1, 2], explicit: false }, settings: { dialog: { gap: 0.1 } },
    warn: (s) => warnings.push(s), ...changes };
}
const open = (r, build = 'build-a') => openProjectCache(r, async () => build);
const folders = (root) => fs.readdir(root);
const records = async (root) => (await fs.readdir(root, { recursive: true })).filter((n) => n.endsWith('.cache'));

Deno.test('cache: detailed growth and narrow transitions do not return as counted starts on resume', () => temporary(async (dir) => {
  const soup = [...block(-2, 2, -.2, .2, 0, 2), ...block(-2, 2, -1, 1, 2, 4), ...block(-6, 6, -1, 1, 4, 6)];
  const support = supportPrintability(soup, [{ id: '0', ranges: [[0, soup.length / 9]] }], [], nominalContext(.4, .8, .2));
  assert(support.starts.some((s) => s.root === 'narrow-below') && support.growth.length);
  const value = { ...data, stats: { ...data.stats, ...printabilityStats(support) },
    diagnostics: { support, offset: { ...data.offset }, coverage: { basis: 'sampled-contact-reach',
      area: 0, total: 0, points: [], sourceFaces: [], contacts: [] } } };
  assert(value.stats.supportFindings === 1 && value.stats.supportFirstZ === .4);
  const requestData = request(dir), cache = await open(requestData);
  await cache.save(1, value);
  const resumed = await (await open(requestData)).load(1);
  assert(same(resumed, value), 'detailed observations or their excluded counts changed');
  assert(supportDiagnosticLine(resumed.stats) === supportDiagnosticLine(value.stats));
}));

Deno.test('cache: resumed support diagnostics preserve locations, width context and warnings', () => temporary(async (dir) => {
  const support = supportPrintability(block(-2, 2, -1, 1, 2, 4), [{ id: '0', ranges: [[0, 12]] }], [], nominalContext(0.4, 0.8, 0.2));
  const value = { ...data, stats: { ...data.stats, ...printabilityStats(support) },
    diagnostics: { support, offset: { ...data.offset }, coverage: { basis: 'sampled-contact-reach', area: 1, total: 2,
      points: [[0, 0, 4, 1]], sourceFaces: [[0]], contacts: [] } } };
  const r = request(dir), c = await open(r);
  await c.save(1, value);
  const got = await (await open(r)).load(1);
  assert(same(got, value), 'resumed diagnostic locations/settings changed');
  assert(supportDiagnosticLine(got.stats) === supportDiagnosticLine(value.stats), 'resume warning changed');
  assert(await (await open(r, 'new-diagnostics-runtime')).load(1) === null, 'old runtime bypassed diagnostic generation');
  for (const mutate of [
    (v) => { delete v.diagnostics; },
    (v) => { v.diagnostics.offset.z += 1; },
    (v) => { v.diagnostics.support.starts[0].bounds[0] = NaN; },
    (v) => { v.diagnostics.coverage.sourceFaces = []; },
    (v) => { v.stats.supportFindings += 1; },
  ]) {
    const broken = structuredClone(value); mutate(broken);
    let failed = false;
    try { await c.save(2, broken); } catch { failed = true; }
    assert(failed && await (await open(r)).load(2) === null, 'malformed diagnostics became a completed checkpoint');
  }
}));

Deno.test('cache: persist exact geometry, offsets, stats and zero-fin objects; remove only completed run', () => temporary(async (dir) => {
  const r = request(dir), root = `${r.input}.fins-cache`, c = await open(r);
  await c.save(1, data);
  await c.save(2, { ...data, triangles: new Float32Array() });
  const resumed = await open(r);
  const first = await resumed.load(1), second = await resumed.load(2);
  assert(same(first, data), 'checkpoint changed geometry or metadata');
  assert(second && second.triangles.length === 0, 'zero-fin object treated as a miss');
  assert(await resumed.load(3) === null, 'absent object reused');
  await resumed.finish();
  let gone = false;
  try { await fs.stat(root); } catch (e) { gone = e.code === 'ENOENT'; }
  assert(gone, 'completed cache left behind');
}));

Deno.test('cache: invalidate changed source, selection, settings or engine; retain other runs', () => temporary(async (dir) => {
  const r = request(dir), root = `${r.input}.fins-cache`, c = await open(r);
  await c.save(1, data);
  for (const [changes, build] of [
    [{ bytes: new Uint8Array([1, 2, 4]) }, 'build-a'],
    [{ selection: { objects: [1], explicit: true } }, 'build-a'],
    [{ selection: { objects: [1, 2], explicit: true } }, 'build-a'],
    [{ settings: { dialog: { gap: 0.2 } } }, 'build-a'],
    [{ settings: { dialog: { gap: 0.1, sideClearance: 0.5 } } }, 'build-a'],
    [{ settings: { dialog: { gap: 0.1, bottomGap: 0.3 } } }, 'build-a'],
    [{ settings: { dialog: { gap: 0.1, bottomAnchors: true } } }, 'build-a'],
    [{}, 'build-b'],
  ]) {
    const warnings = [], other = await open(request(dir, changes, warnings), build);
    assert(await other.load(1) === null, 'stale result accepted');
    assert(warnings.some((s) => s.includes('no compatible')), 'invalidation not explained');
    await other.finish();
    assert((await records(root)).length === 1, 'other run deleted the original checkpoint');
  }
  assert(same(await (await open(r)).load(1), data), 'original cache no longer reusable');
}));

Deno.test('cache: settings key order and input filename do not change content identity', () => temporary(async (dir) => {
  const cacheDir = path.join(dir, 'shared'), r = request(dir, { cacheDir, settings: { dialog: { gap: 0.1, layerHeight: 0.2 } } });
  await (await open(r)).save(1, data);
  const c = await open({ ...r, input: path.join(dir, 'renamed.3mf'), settings: { dialog: { layerHeight: 0.2, gap: 0.1 } } });
  assert(same(await c.load(1), data), 'equivalent settings/content missed the cache');
  await c.finish();
  assert((await fs.stat(cacheDir)).isDirectory() && (await folders(cacheDir)).length === 0,
    'custom cache parent was removed');
}));

Deno.test('cache: corrupt records warn and miss; incomplete writes and unrelated files survive cleanup', () => temporary(async (dir) => {
  const warnings = [], r = request(dir, {}, warnings), root = `${r.input}.fins-cache`;
  await (await open(r)).save(1, data);
  const [record] = await records(root), file = path.join(root, record), bytes = await fs.readFile(file);
  bytes[bytes.length - 1] ^= 1;
  await fs.writeFile(file, bytes);
  const folder = path.dirname(file);
  await fs.writeFile(path.join(folder, 'object-2-interrupted.cache.tmp'), 'incomplete');
  await fs.writeFile(path.join(folder, 'notes.txt'), 'unrelated');
  await fs.writeFile(path.join(root, 'keep.txt'), 'keep');
  const c = await open(r);
  assert(await c.load(1) === null && await c.load(2) === null, 'corrupt or partial record reused');
  assert(warnings.some((s) => s.includes('checksum mismatch')), 'corruption not reported');
  await c.save(1, data);
  await c.finish();
  assert((await records(root)).length === 0, 'completed checkpoints retained');
  assert(await fs.readFile(path.join(root, 'keep.txt'), 'utf8') === 'keep', 'unrelated root file removed');
  assert(await fs.readFile(path.join(folder, 'notes.txt'), 'utf8') === 'unrelated', 'unrelated run file removed');
  assert(await fs.readFile(path.join(folder, 'object-2-interrupted.cache.tmp'), 'utf8') === 'incomplete', 'unknown temporary write removed');
}));

Deno.test('cache: symlinked checkpoint is not read and cleanup cannot delete its target', () => temporary(async (dir) => {
  const r = request(dir), root = `${r.input}.fins-cache`, warnings = [];
  const c = await open(r); await c.save(1, data);
  const [record] = await records(root), file = path.join(root, record), outside = path.join(dir, 'keep.bin');
  await fs.rename(file, outside); await fs.symlink(outside, file);
  const next = await open({ ...r, warn: (s) => warnings.push(s) });
  assert(await next.load(1) === null, 'symlink followed');
  await next.finish();
  assert((await fs.stat(outside)).size > 0, 'symlink target deleted');
  assert(warnings.some((s) => s.includes('not a regular file')), 'symlink not reported');
}));

Deno.test('cache: failed write is fatal and leaves earlier checkpoints intact', () => temporary(async (dir) => {
  const r = request(dir), root = `${r.input}.fins-cache`, c = await open(r);
  await c.save(1, data);
  const [name] = await folders(root), folder = path.join(root, name), moved = path.join(root, 'moved');
  await fs.rename(folder, moved); await fs.writeFile(folder, 'not a directory');
  let error;
  try { await c.save(2, data); } catch (e) { error = e; }
  assert(error?.message.includes('cannot save checkpoint for object 2'), 'write failure was not fatal/actionable');
  await fs.unlink(folder); await fs.rename(moved, folder);
  assert(same(await (await open(r)).load(1), data), 'previous checkpoint lost');
}));

Deno.test('cache: concurrent writers use independent records and cleanup does not remove unseen writes', () => temporary(async (dir) => {
  const r = request(dir), a = await open(r), b = await open(r);
  await Promise.all([a.save(1, data), b.save(2, data)]);
  await a.finish();
  assert(same(await (await open(r)).load(2), data), 'one writer removed another writer\'s checkpoint');
  await b.finish();
}));

Deno.test('cache: source build identity detects uncommitted engine/schema changes without Git', () => temporary(async (dir) => {
  await fs.mkdir(path.join(dir, 'plugins/cli'), { recursive: true });
  await fs.mkdir(path.join(dir, 'plugins/shared/engine'), { recursive: true });
  await fs.mkdir(path.join(dir, 'web/fins'), { recursive: true });
  await fs.copyFile(new URL('../../../web/fins/diagnostics.js', import.meta.url), path.join(dir, 'web/fins/diagnostics.js'));
  const module = path.join(dir, 'plugins/cli/project-cache.mjs');
  await fs.copyFile(new URL('../project-cache.js', import.meta.url), module);
  await fs.copyFile(new URL('../project-material-records.js', import.meta.url), path.join(dir, 'plugins/cli/project-material-records.js'));
  const { runtimeIdentity } = await import(pathToFileURL(module).href);
  const before = await runtimeIdentity();
  await fs.writeFile(path.join(dir, 'web/fins.js'), 'changed engine');
  const engine = await runtimeIdentity();
  await fs.writeFile(path.join(dir, 'plugins/shared/engine/options.json'), '{"changed":true}');
  const schema = await runtimeIdentity();
  await fs.writeFile(path.join(dir, 'plugins/cli/project-turning.js'), 'changed turning planner');
  const turning = await runtimeIdentity();
  assert(before !== engine && engine !== schema, 'unstamped source edits reused a build identity');
  assert(schema !== turning, 'turning planner omitted from runtime identity');
  assert(turning === await runtimeIdentity(), 'identity unstable for unchanged files');
  await fs.mkdir(path.join(dir, 'web/prop'), {recursive:true});
  await fs.writeFile(path.join(dir, 'web/prop/turn-frame.js'), 'changed shared turning sweep');
  const turnFrame = await runtimeIdentity();
  assert(turning !== turnFrame, 'shared turning geometry omitted from runtime identity');
  assert(turnFrame === await runtimeIdentity(), 'identity unstable for unchanged files');
  let materialBuild = await runtimeIdentity();
  for (const file of ['web/contact-materials.js', 'web/support-material-mesh.js', 'web/threemf/write.js',
    'plugins/cli/project-materials.js', 'plugins/cli/project-material-records.js']) {
    await fs.mkdir(path.dirname(path.join(dir, file)), { recursive: true });
    await fs.writeFile(path.join(dir, file), `changed material precision: ${file}`);
    const changed = await runtimeIdentity();
    assert(changed !== materialBuild, `old lossy material cache not invalidated by ${file}`);
    materialBuild = changed;
  }

  await fs.writeFile(path.join(dir, 'web/fins/sections.js'), 'changed section implementation');
  const sections = await runtimeIdentity();
  assert(sections !== materialBuild, 'new section module did not invalidate runtime identity');
}));


const converted = () => ({
  ...data,
  baked: { fingerprint:'a'.repeat(64), sourceSHA256:'b'.repeat(64), settingsSHA256:'c'.repeat(64), runtime:'d'.repeat(64),
    materialPolicy:'base-material-on-cuts', warnings:['Sliced material regions may differ.'],
    compatibility:{buildIndex:0,objectId:'10',negativeOccurrences:1,materials:[{filament:2,roles:{wall_filament:1}}]},
    removed:[{path:'3D/removed.model',objectId:2,route:[1]}],
    parts:[{ positions:Float64Array.of(1/3,0,0,1/3+2**-40,0,0,1/3,1,0),
      vertexIDs:Uint32Array.of(7,8,9),sourceFaces:Int32Array.of(-1),positionOrigin:[37,51,0],
      source:{path:'3D/body.model',objectId:1,partId:1,route:[0,1]}, objectAttributes:{id:'1'},modelAttributes:{},
      properties:[],triangleAttributes:[{paint_color:'8',paint_seam:'4',paint_supports:'8'}],
      settings:{attributes:{id:'1',subtype:'normal_part'},metadata:[['extruder','2'],['wall_filament','1']]},collapsedFaces:0}]
  }
});
Deno.test('cache: complete baked bodies retain float64 boundaries, painting, identities, settings and warnings',()=>temporary(async(dir)=>{
  const r=request(dir),c=await open(r),value=converted(); await c.save(1,value); await c.save(2,data);
  const resumed=await open(r),got=await resumed.load(1),plain=await resumed.load(2);
  assert(got.baked.parts[0].positions instanceof Float64Array && got.baked.parts[0].vertexIDs instanceof Uint32Array
    && got.baked.parts[0].sourceFaces instanceof Int32Array,'geometry types lost');
  assert(got.baked.parts[0].positions[0]!==got.baked.parts[0].positions[3],'paint boundary collapsed to float32');
  const stable=v=>ArrayBuffer.isView(v)?{type:v.constructor.name,data:Array.from(v)}:Array.isArray(v)?v.map(stable)
    :v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,stable(v[k])])):v;
  assert(JSON.stringify(stable(got))===JSON.stringify(stable(value)),'conversion checkpoint changed');
  assert(same(plain,data) && !plain.baked,'unaffected record acquired conversion');
  await resumed.finish();
}));
Deno.test('cache: incomplete baked records never become completed checkpoints',()=>temporary(async(dir)=>{
  const r=request(dir),c=await open(r);
  for(const mutate of [v=>v.baked.parts[0].positions[0]=NaN,v=>v.baked.parts[0].vertexIDs=Uint32Array.of(0),
    v=>v.baked.parts[0].sourceFaces=Int32Array.of(-2),v=>v.baked.parts[0].triangleAttributes=[],
    v=>v.baked.warnings=[],v=>v.baked.analysisPositions=new Float64Array(9),v=>v.triangles=new Float32Array()]) {
    const value=converted(); mutate(value); let error;
    try {await c.save(1,value);}catch(e){error=e;}
    assert(error?.message.includes('cannot save checkpoint'),'invalid baked record saved');
    assert(await (await open(r)).load(1)===null,'failed conversion checkpoint reused');
  }
}));
Deno.test('cache: checksum and version reject damaged baked geometry before reuse',()=>temporary(async(dir)=>{
  for(const version of [false,true]) {
    const warnings=[],r=request(dir,{settings:{version}},warnings),c=await open(r); await c.save(1,converted());
    const root=`${r.input}.fins-cache`,record=(await records(root)).find(n=>n.endsWith('.cache'));
    const file=path.join(root,record),bytes=await fs.readFile(file); bytes[version?7:bytes.length-1]^=version?0x40:1; await fs.writeFile(file,bytes);
    assert(await (await open(r)).load(1)===null,'damaged conversion reused');
    assert(warnings.some(w=>w.includes(version?'header':'checksum')),'invalid checkpoint not explained');
    await c.finish();
  }
}));

const materialData = () => ({ ...data, materialParts: [
  { role:'body',filament:1,triangles:data.triangles.slice() },
  { role:'tine',filament:2,triangles:Float32Array.of(0,0,0,1,0,0,0,1,0) },
] });
Deno.test('cache: material partitions roundtrip exactly with and without baked bodies',()=>temporary(async(dir)=>{
  const r=request(dir),c=await open(r);
  for(const [number,baked] of [[1,false],[2,true]]) {
    const value={...(baked?converted():{}),...materialData()};
    await c.save(number,value);
    assertEquals(await (await open(r)).load(number),value,'material or converted output changed');
  }
  const empty={...data,triangles:new Float32Array(),materialParts:[]};
  await c.save(3,empty);assert(same(await (await open(r)).load(3),empty));
  const changed=await open({...r,settings:{...r.settings,tineExtruder:3}});
  assert(await changed.load(1)===null,'material selector changed but checkpoint reused');
}));

Deno.test('cache: incomplete, malformed and damaged material records cannot be reused',()=>temporary(async(dir)=>{
  for(const mutate of [v=>v.materialParts=[],v=>v.materialParts[0].role='unknown',
    v=>v.materialParts[0].filament=0,v=>v.materialParts[0].triangles[0]=NaN,
    v=>v.materialParts[1].role='body',v=>v.materialParts[0].triangles=new Float32Array(8)]) {
    const value=materialData();mutate(value);const c=await open(request(dir));let failed=false;
    try {await c.save(1,value);}catch(e){failed=/cannot save checkpoint/.test(e.message);}
    assert(failed,'invalid material record saved');
    assert(await (await open(request(dir))).load(1)===null);
  }
  const warnings=[],r=request(dir,{},warnings),c=await open(r);await c.save(1,materialData());
  const root=`${r.input}.fins-cache`,record=(await records(root)).find(n=>n.endsWith('.cache'));
  const file=path.join(root,record),bytes=await fs.readFile(file);bytes[bytes.length-1]^=1;await fs.writeFile(file,bytes);
  assert(await (await open(r)).load(1)===null);assert(warnings.some(w=>w.includes('checksum')));
}));

Deno.test('cache: material and baked records retain diagnostics and reject missing findings',()=>temporary(async(dir)=>{
  const support=supportPrintability(block(-2,2,-1,1,2,4),[{id:'0',ranges:[[0,12]]}],[],nominalContext(.4,.8,.2));
  const diagnostics={support,offset:{...data.offset},coverage:{basis:'sampled-contact-reach',area:0,total:0,points:[],sourceFaces:[],contacts:[]}};
  const r=request(dir),c=await open(r);
  for(const [number,baked] of [[1,false],[2,true]]){
    const value={...(baked?converted():{}),...materialData(),diagnostics,
      stats:{...data.stats,...printabilityStats(support)}};
    await c.save(number,value);
    const resumed=await (await open(r)).load(number);
    assertEquals(resumed,value,'material checkpoint lost its diagnostic or baked fields');
    assertEquals(supportDiagnosticLine(resumed.stats),supportDiagnosticLine(value.stats));
    const broken=structuredClone(value);delete broken.diagnostics;
    let failed=false;try{await c.save(number+10,broken);}catch{failed=true;}
    assert(failed && await (await open(r)).load(number+10)===null,'missing diagnostics accepted');
  }
}));

Deno.test('cache: matched contacts retain several materials per role and reject missing matching diagnostics',()=>temporary(async(dir)=>{
 const r=request(dir),c=await open(r),value=materialData();
 const support=supportPrintability(block(-2,2,-1,1,2,4),[{id:'0',ranges:[[0,12]]}],[],nominalContext(.4,.8,.2));
 value.stats={...value.stats,...printabilityStats(support)};
 value.diagnostics={support,offset:{...value.offset},coverage:{basis:'sampled-contact-reach',area:0,total:0,points:[],sourceFaces:[],contacts:[]}};
 value.materialParts.push({role:'tine',filament:3,triangles:Float32Array.of(2,0,0,3,0,0,2,1,0)});
 value.contactMaterials={version:1,fallback:3,diagnostics:[{role:'tine',code:'unresolved-contact-material',volume:.25}]};
 await c.save(1,value);assertEquals(await (await open(r)).load(1),value);
 for(const mutate of [v=>delete v.contactMaterials,v=>v.contactMaterials.version=2,v=>v.contactMaterials.diagnostics[0].volume=NaN,v=>delete v.materialParts]){
  const broken=structuredClone(value);mutate(broken);let failed=false;
  try{await c.save(2,broken);}catch{failed=true;}assert(failed,'partial matching checkpoint was saved');assert(await c.load(2)===null);
 }
}));

Deno.test('cache: precise identified materials survive with matching and baked bodies', () =>
  temporary(async (dir) => {
    const r = request(dir), c = await open(r);
    for (const [number, baked] of [[1, false], [2, true]]) {
      const value = { ...(baked ? converted() : {}), ...materialData() };
      value.materialParts[0] = {
        role: 'body',
        filament: 1,
        triangles: Float64Array.of(
          1 / 3,
          0,
          0,
          1,
          0,
          0,
          0,
          1e-12,
          0,
          1 / 3,
          0,
          0,
          1,
          0,
          0,
          0,
          1e-12,
          0,
        ),
        vertexIds: Uint32Array.of(0, 1, 2, 3, 4, 5),
      };
      value.contactMaterials = { version: 1, fallback: 1, diagnostics: [] };
      await c.save(number, value);
      assertEquals(await (await open(r)).load(number), value);
      const changed = await open(r, 'old-lossy-runtime');
      assertEquals(await changed.load(number), null);
    }
  }));

Deno.test('cache: precise material identities and coordinate metadata are validated', () =>
  temporary(async (dir) => {
    const { createHash } = await import('node:crypto');
    const r = request(dir), c = await open(r);
    const value = materialData();
    value.materialParts[0].triangles = Float64Array.from(data.triangles);
    value.materialParts[0].vertexIds = Uint32Array.of(0, 1, 2);
    for (
      const mutate of [(p) => delete p.vertexIds, (p) =>
        p.vertexIds = [0, 1, 2], (p) =>
        p.vertexIds = Uint32Array.of(0, 1), (p) =>
        p.vertexIds = Uint32Array.of(0, 0, 2)]
    ) {
      const bad = structuredClone(value);
      mutate(bad.materialParts[0]);
      let rejected = false;
      try {
        await c.save(1, bad);
      } catch {
        rejected = true;
      }
      assert(rejected, 'invalid vertex identities saved');
    }
    await c.save(1, value);
    const root = `${r.input}.fins-cache`, file = path.join(root, (await records(root))[0]);
    const bytes = await fs.readFile(file),
      size = bytes.readUInt32LE(40),
      original = JSON.parse(bytes.subarray(44, 44 + size));
    for (
      const mutate of [(m) => m.materials.parts[0].precision = 4, (m) =>
        m.materials.parts[0].vertices = null, (m) =>
        m.materials.parts[0].vertices--, (m) =>
        m.materials.version = 99]
    ) {
      const meta = structuredClone(original);
      mutate(meta);
      const json = Buffer.from(JSON.stringify(meta)), len = Buffer.alloc(4);
      len.writeUInt32LE(json.length);
      const body = Buffer.concat([len, json, bytes.subarray(44 + size)]);
      await fs.writeFile(
        file,
        Buffer.concat([bytes.subarray(0, 8), createHash('sha256').update(body).digest(), body]),
      );
      assertEquals(
        await (await open(r)).load(1),
        null,
        'valid-checksum corrupt material record reused',
      );
    }
  }));

Deno.test('cache: legacy material v1/v2 decoding remains explicit', () =>
  temporary(async (dir) => {
    const { createHash } = await import('node:crypto');
    const r = request(dir), c = await open(r);
    for (const version of [1, 2]) {
      const value = materialData();
      if (version === 2) value.contactMaterials = { version: 1, fallback: 1, diagnostics: [] };
      await c.save(version, value);
      const root = `${r.input}.fins-cache`,
        file = path.join(root, (await records(root)).find((f) => f.includes(`object-${version}-`)));
      const bytes = await fs.readFile(file),
        size = bytes.readUInt32LE(40),
        meta = JSON.parse(bytes.subarray(44, 44 + size));
      meta.materials.version = version;
      for (const p of meta.materials.parts) {
        delete p.precision;
        delete p.vertices;
      }
      const json = Buffer.from(JSON.stringify(meta)), len = Buffer.alloc(4);
      len.writeUInt32LE(json.length);
      const body = Buffer.concat([len, json, bytes.subarray(44 + size)]);
      await fs.writeFile(
        file,
        Buffer.concat([bytes.subarray(0, 8), createHash('sha256').update(body).digest(), body]),
      );
      assertEquals(await (await open(r)).load(version), value);
    }
  }));
