/** Opt-in, serial, actual-app roof-contact regression. No test modules are served.
 * CHROME=<sandbox wrapper> deno run --cached-only -A prototype/ui-smoke/roof-contacts.js
 * --input accepts a repo-local analysis JSON; it does not assert public provenance.
 * Use explicit --step-bores false to preserve an uncut supplied source.
 * Use --step-bores true --mode capture for a separate default-step investigation.
 * --out must be below tmp/roof-caps/browser. Default fixture adds rims, not caps;
 * dependency-only stages are explicitly NOT RUN without a real cap-producing input.
 * Generated reports/downloads are not fixtures. No native slicer/print claim.
 */
import puppeteer from 'npm:puppeteer-core@24';
import { serveDir } from 'jsr:@std/http@1/file-server';
import { assert, assertEquals as stdAssertEquals } from 'jsr:@std/assert';

// Never emit megabyte assertion arrays/diffs into lifecycle logs.
function assertEquals(actual, expected, message = 'values differ') {
  try { stdAssertEquals(actual, expected, message); }
  catch {
    const size = x => Array.isArray(x) ? `array(${x.length})` : x === null || typeof x !== 'object' ? JSON.stringify(x) : 'object';
    throw Error(`${message}; actual=${size(actual)}, expected=${size(expected)} (diff omitted)`);
  }
}
import { holedRoof, rotation } from '../../tests/roof_fixtures.js';
import { block } from '../../tests/_util.js';
import { readSTL } from '../../web/stl.js';
import { readThreeMF, SESSION_PART } from '../../web/threemf.js';
import { unzip } from '../../web/zip.js';

const root = await Deno.realPath(new URL('../../', import.meta.url));
const value = flag => { const i = Deno.args.indexOf(flag); return i < 0 ? null : Deno.args[i + 1]; };
for (let i = 0; i < Deno.args.length; i += 2) {
  assert(['--input', '--out', '--step-bores', '--mode'].includes(Deno.args[i]) && Deno.args[i + 1],
    'usage: [--input JSON] [--out directory] [--step-bores true|false] [--mode lifecycle|capture]');
}
const inside = (path, base) => path === base || path.startsWith(base + '/');
// Check existing ancestors BEFORE mkdir: a sibling-prefix symlink is not contained.
async function confinedDir(path, base) {
  assert(inside(path, base), 'directory outside allowed root');
  let ancestor = path;
  while (true) {
    try { assert(inside(await Deno.realPath(ancestor), base), 'directory symlink outside allowed root'); break; }
    catch (e) { if (!(e instanceof Deno.errors.NotFound)) throw e; ancestor = ancestor.slice(0, ancestor.lastIndexOf('/')); }
  }
  await Deno.mkdir(path, { recursive: true });
  assert(inside(await Deno.realPath(path), base), 'directory symlink outside allowed root');
  return path;
}
const baseOut = await confinedDir(`${root}/tmp/roof-caps/browser`, root);
const realBaseOut = await Deno.realPath(baseOut);
const outArg = value('--out') ?? baseOut;
const out = new URL(outArg.startsWith('/') ? `file://${outArg}/` : `${outArg}/`, `file://${root}/`).pathname.replace(/\/$/, '');
assert(inside(out, baseOut), 'output must be in tmp/roof-caps/browser');
await confinedDir(out, realBaseOut);
for (const dir of ['tmp', 'profile', 'cache', 'config', 'downloads']) await confinedDir(`${out}/${dir}`, realBaseOut);
const mode = value('--mode') ?? 'lifecycle';
assert(['lifecycle', 'capture'].includes(mode), 'invalid mode');
const stepArg = value('--step-bores');
assert(stepArg === null || ['true', 'false'].includes(stepArg), 'step-bores must be true or false');
const stepBores = stepArg === null ? null : stepArg === 'true';
Deno.env.set('TMPDIR', `${out}/tmp`); // Never replace HOME, CODEX_HOME or supplied tool caches.
const report = { status: 'running', input: value('--input') ? 'provided-analysis' : 'procedural-widened-holed-roof',
  mode, stepBores: { requested: stepBores, reason: stepArg !== null ? 'explicit CLI control' : 'app default' },
  stages: [], console: [], network: [], gaps: [], started: new Date().toISOString() };
async function save() {
  await Deno.writeTextFile(`${out}/RESULTS.json`, JSON.stringify(report, null, 2));
  await Deno.writeTextFile(`${out}/RESULTS.md`, `# Roof contacts: ${report.status}\n\nInput: ${report.input}\n\n`
    + report.stages.map(s => `- **${s.status}** ${s.name}${s.error ? ': ' + s.error : ''}`).join('\n')
    + '\n\n## Gaps\n' + report.gaps.map(s => '- ' + s).join('\n')
    + `\n\nStep control: ${JSON.stringify(report.stepBores)}\n\nArtifacts: ${report.inputArtifacts?.directory ?? 'not yet captured'}\n`
    + `\nConsole: ${report.console.length} warning/error entries retained in RESULTS.json.\n`
    + '\nNo native print validation, grip-color or physical result claim. Broad UI/vs-base gates are separate.\n');
}
await save();
let stageName = 'setup', page, browser, server;
async function stage(name, fn) {
  stageName = name;
  const s = { name, status: 'running', started: new Date().toISOString() };
  report.stages.push(s); await save(); console.log(`START ${name}`);
  const t = performance.now();
  try { s.evidence = await fn(); s.status = s.evidence?.notRun ? 'NOT RUN' : 'pass'; }
  catch (e) { s.status = 'FAIL'; s.error = String(e.stack ?? e).slice(0, 2500); throw e; }
  finally { s.ms = Math.round(performance.now() - t); await save(); console.log(`${s.status} ${name} (${s.ms}ms)`); }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function snapshot(reason) {
  const state = await page.evaluate(() => {
    const b = window.h?.build, p = window.h?.part, settings = window.h?.settings;
    const buttons = Object.fromEntries(['fins-toggle', 'remove-fins-toggle', 'restore-fins', 'rot-x', 'export', 'save'].map(id => {
      const e = document.getElementById(id);
      return [id, e ? { text: e.textContent, disabled: e.disabled, hidden: e.hidden, visible: !!e.getClientRects().length } : null];
    }));
    return { readyState: document.readyState, debugHook: !!window.__sf,
      finsVisible: settings?.finsVisible, finMode: settings?.finMode,
      lastBuilt: b?.lastBuilt ? { keys: Object.keys(b.lastBuilt), fins: b.lastBuilt.fins?.length, vertices: b.lastBuilt.triangles?.length } : null,
      finOpts: b?.finOpts(), buildPending: b?.buildPending(), inspectionPending: b?.inspectionPending(),
      workers: window.roofWorkerCounts, workerReplies: window.roofWorkerEvidence?.length,
      part: !!p?.part, topology: !!p?.topology, result: !!p?.lastResult,
      steps: [...document.querySelectorAll('[id*="step"], [id*="status"], [id*="spinner"], [id*="live-msg"]')].map(e => ({ id: e.id, text: e.textContent, hidden: e.hidden, disabled: e.disabled })), buttons };
  });
  state.activeWorkers = page.workers().map(w => w.url());
  const entry = { stage: stageName, reason, at: new Date().toISOString(), ...state };
  (report.snapshots ??= []).push(entry); await save();
  console.log(`STATE ${reason}: ${JSON.stringify({ finsVisible: state.finsVisible, finMode: state.finMode, lastBuilt: state.lastBuilt, pending: state.buildPending, inspection: state.inspectionPending, workers: state.workers, part: state.part, result: state.result })}`);
  return state;
}
async function settle() {
  await sleep(300);
  const start = performance.now();
  let nextSnapshot = 0;
  while (true) {
    const now = performance.now();
    const state = now >= nextSnapshot ? await snapshot('settle') : await page.evaluate(() => ({ lastBuilt: !!h.build.lastBuilt, buildPending: h.build.buildPending(), inspectionPending: h.build.inspectionPending() }));
    if (now >= nextSnapshot) nextSnapshot = now + 5000;
    if (state.lastBuilt && !state.buildPending && !state.inspectionPending) return;
    const elapsed = performance.now() - start;
    if (elapsed >= 10000 && !state.lastBuilt && !state.buildPending && !state.inspectionPending) {
      await snapshot('before idle failure');
      throw Error(`${stageName}: no build and no pending work after 10s; see snapshots`);
    }
    if (elapsed >= Number(Deno.env.get('ROOF_DIAGNOSTIC_MS') ?? 120000)) {
      await snapshot('before timeout');
      for (const w of page.workers()) {
        let timer;
        try { (report.workerDiagnostics ??= []).push(await Promise.race([w.evaluate(() => ({ url: location.href, handler: typeof self.onmessage })), new Promise((_, reject) => { timer = setTimeout(() => reject(Error('worker evaluate unresponsive')), 1000); })])); }
        catch (e) { (report.workerDiagnostics ??= []).push({ url: w.url(), error: String(e) }); }
        finally { clearTimeout(timer); }
      }
      await save();
      throw Error(`${stageName}: build/inspection deadline reached; see snapshots`);
    }
    await sleep(100);
  }
}
const click = id => page.evaluate(id => { const e = document.getElementById(id); if (!e || e.disabled || e.hidden) throw Error(`unavailable control ${id}`); e.click(); }, id);
async function change(id, val, event = 'input') {
  await page.evaluate((id, val, event) => {
    const e = document.getElementById(id); if (!e) throw Error(`missing control ${id}`);
    if (e.type === 'checkbox') e.checked = val; else e.value = val;
    e.dispatchEvent(new Event(event, { bubbles: true }));
    // A real completed slider edit also emits change. input alone rebuilds the
    // preview, but intentionally does not commit history/session/plate settings.
    if (event === 'input') e.dispatchEvent(new Event('change', { bubbles: true }));
  }, id, val, event); await settle();
  if (event === 'input') {
    const committed = await page.evaluate(id => ({ actual: document.getElementById(id).value, saved: h.history.sessionForm()[id] }), id);
    assertEquals(committed.saved, committed.actual, `committed ${id} setting`);
    assertEquals(Number(committed.actual), Number(val), `resolved ${id} setting`);
  }
}
let input;
if (value('--input')) {
  const path = await Deno.realPath(value('--input'));
  assert(path.startsWith(root + '/'), 'input must already be inside the assigned worktree');
  const d = JSON.parse(await Deno.readTextFile(path));
  assert(d.topology?.pos && d.rot?.length === 9 && d.opts && d.result, 'expected analysis topology.pos, rot, opts, result');
  input = { pos: Array.from(d.topology.pos), rot: d.rot, opts: d.opts, form: d.resolvedForm ?? {}, offset: d.result.offset };
} else input = { pos: [...holedRoof({ xyScale: 1.5 }), ...block(18, 20, -1, 1, 0, 1)], rot: rotation,
  form: { thr: '50', 'bed-pad': 'off', 'tall-ribs': false, tines: false, coverage: '50', 'cutout': 'none', iface: 'off', 'separate-tines': false },
  opts: { bedPad: false, tallRibs: false, tines: false, coverage: .5, layerHeight: .2,
    tunables: { propGap: .2, bottomGap: .2, sideClearance: .35, nozzle: .4, wallLines: 2 } } };
input.stepBores = stepBores;
input.second = [...block(-3, 3, -4, 4, 0, 6)];
async function open(fallback) {
  if (page) await page.close(); // one active test page, one browser process
  page = await browser.newPage();
  page.on('request', req => report.network.push({ event: 'request', url: req.url(), resource: req.resourceType() }));
  page.on('requestfinished', r => report.network.push({ event: 'finished', url: r.url(), status: r.response()?.status() }));
  page.on('requestfailed', r => report.network.push({ event: 'failed', url: r.url(), failure: r.failure() }));
  page.on('workercreated', w => report.network.push({ event: 'workercreated', url: w.url() }));
  page.on('workerdestroyed', w => report.network.push({ event: 'workerdestroyed', url: w.url() }));
  page.on('pageerror', e => report.console.push({ stage: stageName, type: 'pageerror', text: String(e) }));
  page.on('console', m => { if (['error', 'warn'].includes(m.type())) report.console.push({ stage: stageName, type: m.type(), text: m.text() }); });
  await page.evaluateOnNewDocument(fallback => {
    const NativeWorker = window.Worker;
    window.roofWorkerEvidence = [];
    window.roofWorkerInspections = [];
    window.roofWorkerCounts = {};
    window.Worker = class extends NativeWorker {
      constructor(url, opts) {
        const fin = new URL(String(url), location.href).pathname === '/finworker.js';
        if (fin && fallback) throw Error('roof regression: finworker unavailable');
        super(url, opts);
        const counts = window.roofWorkerCounts[new URL(String(url), location.href).pathname] ??= { created: 0, replies: 0, built: 0, errors: 0 };
        counts.created++;
        this.addEventListener('error', e => { counts.errors++; (counts.errorDetails ??= []).push({ message: e.message, filename: e.filename, lineno: e.lineno }); });
        this.addEventListener('message', e => {
          counts.replies++;
          if (e.data.built) counts.built++;
          if (e.data.error) counts.errors++;
          if (!fin) return;
          // Observe real replies only. Do not intercept/modify posts or retain source requests.
          if (e.data.built) window.roofWorkerEvidence.push(structuredClone(e.data.built));
          if (e.data.inspection) window.roofWorkerInspections.push(structuredClone(e.data.inspection));
          if (e.data.inspectionError) console.error(e.data.inspectionError);
          if (e.data.error) console.error(e.data.error);
        });
      }
    };
  }, fallback);
  const response = await page.goto(`http://127.0.0.1:${server.addr.port}/index.html?lang=en`, { waitUntil: 'load' });
  assert(response.ok(), `app HTTP ${response.status()}: ${(await response.text()).slice(0, 200)}`);
  await page.waitForFunction(() => window.__sf, { timeout: 15000 });
  await page.evaluate(async () => {
    window.h = { THREE: await import('three') };
    for (const [key, name] of Object.entries({ settings: 'settings', part: 'part', build: 'finbuild', remove: 'remove', scene: 'scene',
      history: 'history', models: 'models', plates: 'plates', parked: 'parkedbuild', exp: 'export', io: 'io', i18n: 'i18n', keys: 'finkeys', filter: 'finfilter' })) h[key] = await import(`./ui/${name}.js`);
    h.input = await (await fetch('/__roof-input.json')).json();
    const o = h.input.opts, t = o.tunables ?? {};
    h.defaultStepBores = document.getElementById('step-bores').checked;
    const form = { ...h.history.sessionForm(), ...Object.fromEntries(Object.entries(h.input.form).filter(([k]) => document.getElementById(k))),
      nozzle: String(t.nozzle ?? .4), gap: String(t.propGap ?? .2), 'bottom-gap': String(t.bottomGap ?? .2),
      'side-clearance': String(t.sideClearance ?? .35), coverage: String((o.coverage ?? .5) * 100),
      'bed-pad': o.bedPad ? (t.padStyle ?? 'auto') : 'off', 'tall-ribs': !!o.tallRibs, tines: !!o.tines,
      'tine-density': String((o.tineDensity ?? 0) * 100), 'layer-height': String(o.layerHeight ?? .2),
      'first-layer': String(o.diagnostics?.firstLayerHeight ?? o.layerHeight ?? .2),
      cutout: t.cutout ?? 'none', iface: t.iface || 'off', 'separate-tines': !!t.separateTines };
    if (h.input.stepBores !== null) form['step-bores'] = h.input.stepBores;
    h.requestedForm = structuredClone(form);
    if (document.getElementById('wall-lines')) form['wall-lines'] = String(t.wallLines ?? 2);
    // nozzle is viewer-wide and intentionally excluded by applySettings.
    const nozzle = document.getElementById('nozzle'); nozzle.value = form.nozzle; nozzle.dispatchEvent(new Event('change', { bubbles: true }));
    h.history.applySettings({ form, finMode: 'auto', finsVisible: false });
    const g = new h.THREE.BufferGeometry(); g.setAttribute('position', new h.THREE.Float32BufferAttribute(h.input.pos, 3));
    const m = new h.THREE.Matrix4().setFromMatrix3(new h.THREE.Matrix3().fromArray(h.input.rot));
    h.part.setPart(g, 'roof-regression.stl', { quat: new h.THREE.Quaternion().setFromRotationMatrix(m) });
    document.getElementById('fins-toggle').click();
    h.records = () => h.keys.assignKeys(h.build.lastBuilt.fins.map(f => ({ ...f })));
    h.digest = async value => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value))))].map(x => x.toString(16).padStart(2, '0')).join('');
    h.summary = async b => ({ triangles: b.triangles.length / 3, fins: b.fins.length,
      contacts: b.fins.filter(f => ['rim', 'support-cap'].includes(f.traced)).map(f => ({ id: f.id, kind: f.traced, dependsOn: f.dependsOn ?? [] })),
      trianglesHash: await h.digest(b.triangles), recordsHash: await h.digest(b.fins),
      padHash: await h.digest(b.padTriangles), roles: [...new Set(b.triangles.map(p => JSON.stringify(p.slice(3))))].sort() });
  });
  try { await settle(); } finally { if (!fallback && !report.inputArtifacts) await captureInput(); }
}
const summary = () => page.evaluate(async () => ({ built: await h.summary(h.build.lastBuilt),
  source: await h.digest(Array.from(h.part.topology.pos)), rot: [...h.part.rotM3.elements], offset: h.part.lastResult.offset,
  centre: h.part.part.geometry.userData.centre, opts: h.build.finOpts(), workerReplies: roofWorkerEvidence.length }));
async function captureInput() {
  // Retain the FIRST live source, settings, analysis and normal result even if a
  // subsequent positive assertion fails. Never substitute supplied topology here.
  const captured = await page.evaluate(async () => {
    const actual = Array.from(h.part.topology.pos), form = h.history.sessionForm();
    const diffs = (a, b) => Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])]
      .filter(k => JSON.stringify(a[k]) !== JSON.stringify(b[k])).map(k => [k, { supplied: a[k], resolved: b[k] }]));
    return JSON.stringify({ topology: h.part.topology, result: h.part.lastResult, rot: [...h.part.rotM3.elements],
      opts: h.build.finOpts(), resolvedForm: form, requestedForm: h.requestedForm,
      built: h.build.lastBuilt, workerBuilt: roofWorkerEvidence.at(-1),
      comparison: { defaultStepBores: h.defaultStepBores, resolvedStepBores: document.getElementById('step-bores').checked,
        inputHash: await h.digest(h.input.pos), inputFloat32Hash: await h.digest(h.input.pos.map(Math.fround)),
        actualHash: await h.digest(actual), inputFaces: h.input.pos.length / 9, actualFaces: actual.length / 9,
        sourceMatches: JSON.stringify(h.input.pos) === JSON.stringify(actual), centre: h.part.part.geometry.userData.centre,
        formDifferences: diffs(h.input.form, form), optionDifferences: diffs(h.input.opts, h.build.finOpts()) } },
      (_, v) => ArrayBuffer.isView(v) ? Array.from(v) : v);
  });
  const data = JSON.parse(captured);
  const directory = await confinedDir(`${baseOut}/input-artifacts/${out.slice(baseOut.length).replaceAll('/', '_') || 'default'}`, realBaseOut);
  const { built, workerBuilt, ...analysis } = data;
  await Deno.writeTextFile(`${directory}/actual-analysis.json`, JSON.stringify(analysis));
  await Deno.writeTextFile(`${directory}/actual-source.json`, JSON.stringify(data.topology.pos));
  await Deno.writeTextFile(`${directory}/normal-built.json`, JSON.stringify(built ?? null));
  await Deno.writeTextFile(`${directory}/worker-built.json`, JSON.stringify(workerBuilt ?? null));
  report.inputArtifacts = { directory, ...data.comparison, built: built ? await summary() : null };
  report.stepBores.default = data.comparison.defaultStepBores;
  report.stepBores.resolved = data.comparison.resolvedStepBores;
  await save();
}
async function invariant() {
  return await page.evaluate(async () => {
    const records = h.records(), match = h.filter.matchRemoval(records, h.remove.removedSigs);
    const expected = h.filter.filteredTriangles(h.build.lastBuilt.triangles, records, match.ids).tris;
    const same = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw Error(what); };
    same([...h.remove.removedIds].sort(), [...match.ids].sort(), 'removedIds is not current closure');
    same(h.build.finTris, expected, 'finTris is not filtered closure');
    const mesh = h.build.finMesh?.geometry.getAttribute('position');
    same(mesh ? [...mesh.array] : [], expected.flatMap(v => v.slice(0, 3).map(Math.fround)), 'visible mesh differs from filtered vertices');
    same(h.exp.buildExportGeometry().finTris, [...expected, ...h.build.padTris], 'live export differs from filtered vertices');
    return { ids: [...match.ids].sort((a, b) => a - b), explicit: [...h.remove.removedSigs], vertices: expected.length, hash: await h.digest(expected) };
  });
}
async function pointerRemove(id) {
  if (!await page.evaluate(() => h.remove.removeMode)) await click('remove-fins-toggle');
  const target = await page.evaluate(id => {
    const { THREE, scene: s, build: b } = h, records = h.records(), rec = records.find(f => f.id === id);
    if (!rec) throw Error(`missing requested record ${id}`);
    const { map } = h.filter.filteredTriangles(b.lastBuilt.triangles, records, h.remove.removedIds);
    const ray = new THREE.Raycaster(), rect = s.renderer.domElement.getBoundingClientRect();
    const size = new THREE.Box3().setFromObject(b.finMesh).getSize(new THREE.Vector3()).length();
    b.finMesh.updateMatrixWorld(true);
    for (const [lo, hi] of rec.triRanges) for (let t = lo; t < hi; t += 3) {
      const vs = b.lastBuilt.triangles.slice(t, t + 3).map(p => new THREE.Vector3(...p.slice(0, 3)));
      const c = vs[0].clone().add(vs[1]).add(vs[2]).multiplyScalar(1 / 3);
      const normal = vs[1].clone().sub(vs[0]).cross(vs[2].clone().sub(vs[0])).normalize();
      for (const dir of [normal, normal.clone().negate(), new THREE.Vector3(1, -1, .5).normalize(), new THREE.Vector3(-1, 1, .5).normalize()]) {
        if (dir.lengthSq() < .5) continue;
        s.controls.target.copy(c); s.camera.position.copy(c).addScaledVector(dir, Math.max(12, size));
        s.camera.lookAt(c); s.controls.update(); s.camera.updateMatrixWorld(true);
        const p = c.clone().project(s.camera), x = rect.left + (p.x + 1) * rect.width / 2, y = rect.top + (1 - p.y) * rect.height / 2;
        if (document.elementFromPoint(x, y) !== s.renderer.domElement) continue;
        ray.setFromCamera(new THREE.Vector2(p.x, p.y), s.camera);
        const hit = ray.intersectObject(b.finMesh, false)[0];
        if (hit && records[map[hit.faceIndex]]?.id === id) {
          s.requestRender();
          return { x, y, id, sig: rec.sig, preview: h.filter.removalPreviewTriangles(b.lastBuilt.triangles, records, id, h.remove.removedIds).length };
        }
      }
    }
    throw Error(`no projected centroid ray hits requested record ${id}`);
  }, id);
  await page.mouse.move(target.x, target.y); await sleep(100);
  const hover = await page.evaluate(() => h.scene.scene.children.filter(o => o.isMesh && o.material?.color?.getHex() === 0xff4d4d && o.visible).map(o => o.geometry.getAttribute('position').count));
  assertEquals(hover, [target.preview], 'red hover must show root AND dependent caps');
  await page.mouse.click(target.x, target.y); await settle();
  const state = await invariant(); assert(state.explicit.includes(target.sig), 'canvas click did not store clicked signature');
  return { target, state };
}
async function shortcut(redo) {
  await page.keyboard.down('Meta');
  if (redo) await page.keyboard.down('Shift');
  try { await page.keyboard.press('z'); }
  finally { if (redo) await page.keyboard.up('Shift'); await page.keyboard.up('Meta'); }
}
async function restore() { await page.keyboard.press('Escape'); await click('restore-fins'); await settle(); assertEquals((await invariant()).explicit, []); }

try {
  await stage('confined setup', async () => {
    const web = await Deno.realPath(`${root}/web`);
    server = Deno.serve({ hostname: '127.0.0.1', port: 0, onListen() {} }, async req => {
      const path = new URL(req.url).pathname;
      report.network.push({ event: 'server', path });
      if (path === '/__roof-input.json') return Response.json(input);
      try {
        const resolved = await Deno.realPath(web + decodeURIComponent(path === '/' ? '/index.html' : path));
        if (!resolved.startsWith(web + '/') || !(await Deno.stat(resolved)).isFile) return new Response('Not found', { status: 404 });
        const response = await serveDir(path === '/' ? new Request(new URL('/index.html', req.url), req) : req, { fsRoot: web, quiet: true, showDirListing: false });
        response.headers.set('Content-Security-Policy', "default-src 'self' data: blob:; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; connect-src 'self'; worker-src 'self' blob:");
        return response;
      } catch { return new Response('Not found', { status: 404 }); }
    });
    assert(Deno.env.get('CHROME'), 'CHROME sandbox wrapper is required; no desktop fallback');
    browser = await puppeteer.launch({ executablePath: Deno.env.get('CHROME'), headless: true,
      userDataDir: `${out}/profile`, env: { ...Deno.env.toObject(), TMPDIR: `${out}/tmp`, XDG_CACHE_HOME: `${out}/cache`, XDG_CONFIG_HOME: `${out}/config` },
      args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-background-networking', `--disk-cache-dir=${out}/cache`],
      defaultViewport: { width: 1400, height: 900 }, protocolTimeout: 130000 });
    return { headless: true, server: 'explicit input route + web files only' };
  });
  if (mode === 'capture') {
    await stage('actual default-step source capture (not a lifecycle pass)', async () => {
      await open(false);
      const actual = await summary();
      assert(actual.workerReplies > 0, 'real worker must complete');
      report.gaps.push('Capture only: lifecycle NOT RUN for this source. Default-step compatibility requires separate refusal-stage/baseline investigation.');
      if (!actual.built.contacts.length) report.gaps.push('Default-step actual source generated no roof additions; this is NOT a passed contact control.');
      const sourceProof = await page.evaluate(async () => {
        const { seatedPartTris } = await import('./fins/seating.js');
        const { closedRoofBoundary } = await import('./fins/roof/boundary.js');
        const flat = seatedPartTris(h.part.topology, h.part.rotM3.elements, h.part.lastResult.offset);
        const triangles = Array.from({ length: flat.length / 9 }, (_, f) => Array.from({ length: 3 }, (_, k) => Array.from(flat.slice(f * 9 + k * 3, f * 9 + k * 3 + 3))));
        const proof = closedRoofBoundary(triangles);
        return { valid: proof.valid, reason: proof.reason, witness: proof.witness,
          degenerates: proof.degenerates,
          components: proof.components?.map(c => ({ faces: c.ids.length, volume: c.volume })) };
      });
      await Deno.writeTextFile(`${report.inputArtifacts.directory}/source-proof.json`, JSON.stringify(sourceProof, null, 2));
      return { ...actual, sourceProof };
    });
    report.status = 'DIAGNOSTIC ONLY; compatibility unresolved';
  } else {
  let worker;
  await stage('actual finworker positive control', async () => {
    await open(false); worker = await summary();
    if (value('--input') && stepBores === false) {
      assert(report.inputArtifacts.sourceMatches, 'uncut source hash differs from supplied input; cannot claim source parity');
      assertEquals(worker.rot, input.rot, 'analysis rotation differs');
    }
    assert(worker.workerReplies > 0, 'real finworker did not reply');
    assert(worker.built.contacts.length > 0, 'actual app generated no roof contacts');
    if (value('--input')) assert(worker.built.contacts.some(f => f.kind === 'support-cap' && f.dependsOn.length), 'reporter must produce actual dependent caps');
    if (!value('--input')) {
      assertEquals(worker.built.contacts.filter(f => f.kind === 'rim').length, 4, 'widened holedRoof must add four real rims');
      assertEquals(worker.built.contacts.filter(f => f.kind === 'support-cap').length, 0);
    }
    const evidence = await page.evaluate(async () => await h.summary(roofWorkerEvidence.at(-1)));
    assertEquals(evidence, worker.built, 'live result differs from real worker message');
    const inspection = await page.evaluate(() => {
      const b = h.build.lastBuilt, reply = roofWorkerInspections.at(-1);
      if (!reply || b.inspectionPending || b.inspectionUnavailable) throw Error('real worker inspection not completed');
      for (const key of Object.keys(reply)) if (JSON.stringify(b[key]) !== JSON.stringify(reply[key])) throw Error(`inspection reply differs: ${key}`);
      return { replies: roofWorkerInspections.length, fields: Object.keys(reply) };
    });
    await invariant(); return { ...worker, inspection };
  });
  await stage('inline unavailable-worker parity', async () => {
    await open(true); const inline = await summary();
    assertEquals(inline.workerReplies, 0); assertEquals(inline.source, worker.source); assertEquals(inline.rot, worker.rot);
    assertEquals(inline.opts, worker.opts); assertEquals(inline.built, worker.built, 'exact triangle metadata/dependencies/material roles differ');
    assert(await page.evaluate(() => h.build.lastBuilt.inspectionUnavailable === true), 'fallback must visibly report unavailable inspection');
    return { ...inline, inspection: 'unavailable by runtime design; geometry parity only' };
  });
  await stage('return to worker and actual Remove pointer', async () => {
    await open(false);
    const pair = await page.evaluate(() => {
      const cap = h.build.lastBuilt.fins.find(f => f.traced === 'support-cap' && f.dependsOn?.length);
      h.pair = cap ? { root: cap.dependsOn[0], cap: cap.id } : { root: h.build.lastBuilt.fins.find(f => f.traced === 'rim').id, cap: null };
      return h.pair;
    });
    if (pair.cap === null) report.gaps.push('Procedural fixture has rims but no support caps: dependency-specific positive assertions require --input cap-producing analysis.');
    const removed = await pointerRemove(pair.root);
    assertEquals(removed.state.explicit, [removed.target.sig], 'only clicked root may be explicit');
    if (pair.cap !== null) assert(removed.state.ids.includes(pair.cap), 'root removal did not hide actual cap');
    await page.keyboard.press('Escape'); await shortcut(false); await settle();
    // App accepts Ctrl and Meta on every platform.
    assertEquals((await invariant()).explicit, [], 'undo did not restore');
    await shortcut(true); await settle();
    assertEquals((await invariant()).explicit, [removed.target.sig], 'redo lost explicit root');
    await restore();
    return { pair, removed };
  });
  await stage('root-dependent cap closure', async () => {
    const parent = report.stages.find(s => s.name === 'return to worker and actual Remove pointer').evidence;
    if (parent.pair.cap === null) return { notRun: 'no actual caps; rim-only pointer control is not dependency evidence' };
    assert(parent.removed.state.ids.includes(parent.pair.cap));
    return { actualPair: parent.pair, removedIds: parent.removed.state.ids, explicit: parent.removed.state.explicit };
  });
  await stage('child-alone removal keeps root', async () => {
    const pair = await page.evaluate(() => h.pair);
    if (pair.cap === null) return { notRun: 'default fixture has no caps' };
    const removed = await pointerRemove(pair.cap);
    assert(!removed.state.ids.includes(pair.root), 'removing child hid parent');
    assertEquals(removed.state.ids, [pair.cap]); assertEquals(removed.state.explicit, [removed.target.sig]);
    await restore(); return removed;
  });
  await stage('gap regeneration and 90 degree pose', async () => {
    const pair = await page.evaluate(() => h.pair), removed = await pointerRemove(pair.root);
    await page.evaluate(() => { h.savedSig = [...h.remove.removedSigs]; h.initialGap = document.getElementById('gap').value; });
    await change('gap', '.3');
    const changed = await invariant(); assertEquals(changed.explicit, removed.state.explicit);
    assert(changed.ids.length > 0, 'same orientation gap change lost root');
    if (pair.cap !== null) assert(await page.evaluate(() => h.build.lastBuilt.fins.some(f => f.traced === 'support-cap' && h.remove.removedIds.has(f.id))), 'regeneration lost current root/cap closure');
    await page.keyboard.press('Escape'); await click('rot-x'); await settle();
    const rotated = await invariant(); assertEquals(rotated.explicit, removed.state.explicit);
    assertEquals(rotated.ids, [], '90-degree pose reused old numeric IDs');
    await shortcut(false); await settle();
    const back = await invariant(); assertEquals(back.explicit, removed.state.explicit); assert(back.ids.length > 0);
    return { changed, rotated, back };
  });
  await stage('downloads and saved session reload', downloadsAndReload);
  // Remaining stages below deliberately exercise the live session, not direct restoration APIs.
  await stage('parked rebuild and second model isolation', async () => {
    await page.evaluate(() => {
      h.parkedSlot = h.models.liveSlot();
      const g = new h.THREE.BufferGeometry(); g.setAttribute('position', new h.THREE.Float32BufferAttribute(h.input.second, 3));
      h.models.addSlot(g); h.part.setPart(g, 'second-procedural.stl');
      h.workerStart = roofWorkerEvidence.length;
    }); await settle();
    assertEquals((await invariant()).explicit, [], 'new model inherited removal signatures');
    assertEquals((await invariant()).ids, [], 'new model inherited numeric IDs');
    await change('gap', '.4');
    assert(await page.evaluate(() => h.parked.parkedSettled(120000)), 'parkedSettled timed out');
    const parked = await page.evaluate(async () => {
      const s = h.parkedSlot.stash;
      const candidates = roofWorkerEvidence.slice(h.workerStart).filter(b => b.fins.some(f => ['rim', 'support-cap'].includes(f.traced)));
      if (!candidates.length) throw Error('no actual parked finworker reply captured');
      const built = candidates.at(-1), records = h.keys.assignKeys(built.fins.map(f => ({ ...f })));
      const match = h.filter.matchRemoval(records, new Set(s.state.removedSigs));
      const expected = [...h.filter.filteredTriangles(built.triangles, records, match.ids).tris, ...(built.padTriangles ?? [])];
      if (JSON.stringify(expected) !== JSON.stringify(s.added)) throw Error('parked geometry differs from actual worker closure');
      if (JSON.stringify(s.state.removedSigs) !== JSON.stringify(h.savedSig)) throw Error('parked session stored implicit children');
      h.parkedExpected = expected;
      const base = s.part.name.replace(/\.(stl|3mf|step|stp)$/i, '');
      const g = h.exp.plateGeometry().find(g => g.base === base);
      const [x, y] = h.parkedSlot.xy;
      const placed = expected.map(p => [p[0] + x, p[1] + y, ...p.slice(2)]);
      if (!g || JSON.stringify(g.finTris) !== JSON.stringify(placed)) throw Error(`parked export geometry mismatch for ${base}`);
      return { explicit: s.state.removedSigs, ids: [...match.ids], vertices: expected.length, workerReplies: candidates.length };
    });
    await Deno.writeTextFile(`${out}/parked-comparison.json`, JSON.stringify({ parked, status: 'parked worker/export verified; live comparison pending' }, null, 2));
    await page.evaluate(() => h.models.select(0)); await settle();
    const live = await invariant(); assertEquals(live.explicit, parked.explicit);
    const restored = await page.evaluate(async () => {
      const actual = [...h.build.activeAdded()], expected = h.parkedExpected;
      return { actualHash: await h.digest(actual), expectedHash: await h.digest(expected), actualVertices: actual.length, expectedVertices: expected.length,
        gap: document.getElementById('gap').value, savedGap: h.history.sessionForm().gap };
    });
    await Deno.writeTextFile(`${out}/parked-comparison.json`, JSON.stringify({ parked, live, restored }, null, 2));
    assertEquals(Number(restored.gap), .4, 'model switch lost live plate gap');
    assertEquals(restored.savedGap, restored.gap, 'model switch lost committed plate gap');
    assertEquals(restored.actualHash, restored.expectedHash, 'parked/live complete geometry differs');
    assertEquals(restored.actualVertices, parked.vertices, 'parked/live vertex count differs');
    return { parked, live, restored };
  });
  await stage('five locales Remove tooltip', async () => {
    const english = await page.$eval('#remove-fins-toggle', e => e.title), texts = {};
    for (const lang of ['nl', 'de', 'pt', 'zh', 'ar']) {
      await page.evaluate(lang => h.i18n.setLanguage(lang), lang);
      const text = await page.$eval('#remove-fins-toggle', e => ({ title: e.title, label: e.textContent }));
      assert(text.title && text.title !== english && !text.title.includes('supports resting on it'), `${lang}: raw English dependency tooltip`);
      assert(!text.label.includes('Remove fins'), `${lang}: raw English Remove label`); texts[lang] = text;
    }
    await page.evaluate(() => h.i18n.setLanguage('en')); return texts;
  });
  await stage('console errors', () => {
    const bad = report.console.filter(e => ['error', 'pageerror'].includes(e.type));
    assertEquals(bad, [], 'browser console errors'); return { warnings: report.console.filter(e => e.type === 'warn') };
  });
  report.status = report.gaps.length ? 'passed applicable stages; dependency gaps remain' : 'pass';
  }
} catch (e) {
  report.status = 'FAIL'; report.gaps.push(`Stopped at ${stageName}; later stages not executed.`);
  console.error(String(e.stack ?? e).slice(0, 2500)); Deno.exitCode = 1;
} finally {
  await save();
  if (browser) {
    let timer;
    try { await Promise.race([browser.close(), new Promise((_, reject) => { timer = setTimeout(() => reject(Error('browser close timeout')), 5000); })]); }
    catch (e) { report.gaps.push(String(e)); browser.process()?.kill('SIGKILL'); }
    finally { clearTimeout(timer); await save(); }
  }
  if (server) await server.shutdown();
}

async function download(id, tag) {
  const cdp = await page.createCDPSession();
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: `${out}/downloads`, eventsEnabled: true });
  let filename, guid, timer, starts = 0;
  const begin = e => { starts++; filename = e.suggestedFilename; guid = e.guid; };
  let progress;
  const completed = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(Error(`download timeout: ${id}`)), 120000);
    progress = e => {
      if (e.guid !== guid) return;
      if (e.state === 'completed') resolve();
      if (e.state === 'canceled') reject(Error(`download canceled: ${id}`));
    };
    cdp.on('Browser.downloadWillBegin', begin); cdp.on('Browser.downloadProgress', progress);
  });
  try {
    // Register listeners before real app export clicks; never call the writer here.
    await Promise.all([completed, (async () => { await click('export'); await click(id); })()]);
    assertEquals(starts, 1, 'expected exactly one actual browser download');
    assert(filename && !/[\\/]/.test(filename) && !['.', '..'].includes(filename), 'unsafe download filename');
    const file = await Deno.realPath(`${out}/downloads/${filename}`);
    assert(file.startsWith(await Deno.realPath(`${out}/downloads`) + '/'), 'download outside allowed directory');
    const bytes = await Deno.readFile(file), path = `${out}/downloads/${tag}.${filename.split('.').at(-1)}`;
    await Deno.rename(file, path);
    return { bytes, path, filename };
  } finally {
    clearTimeout(timer); cdp.off('Browser.downloadWillBegin', begin); cdp.off('Browser.downloadProgress', progress); await cdp.detach();
  }
}
async function downloadsAndReload() {
  assertEquals(await page.evaluate(() => h.plates.currentPlate().models.length), 1, 'session export requires one model');
  const before = await invariant();
  const settingsBefore = await page.evaluate(() => ({ form: h.history.sessionForm(), mode: h.settings.finMode, visible: h.settings.finsVisible }));
  assert(before.explicit.length && before.ids.length, 'download must exercise an actual removed root');
  const geometry = await page.evaluate(() => {
    const g = h.exp.buildExportGeometry();
    return { part: g.partTris, fins: g.finTris, session: g.session() };
  });
  geometry.bed = await page.evaluate(async () => ({ ...(await import('./ui/volume.js')).currentVolume() }));
  await Deno.writeTextFile(`${out}/expected-export.json`, JSON.stringify(geometry));
  const flat = tris => tris.flatMap(p => p.slice(0, 3).map(Math.fround));
  const fins = await download('export-fins', 'removed-fins');
  assertEquals(Array.from(readSTL(fins.bytes)), flat(geometry.fins), 'downloaded fins STL differs from filtered export');
  const full = await download('export-stl', 'removed-part-and-fins');
  assertEquals(Array.from(readSTL(full.bytes)), flat([...geometry.part, ...geometry.fins]), 'downloaded full STL differs');
  const sessionFile = await download('export-3mf', 'removed-session');
  const archive = await unzip(sessionFile.bytes), saved = JSON.parse(new TextDecoder().decode(archive.get(SESSION_PART)));
  assertEquals(saved, geometry.session); assertEquals(saved.removed, before.explicit, 'saved session stores implicit dependents');
  const parsed = await readThreeMF(sessionFile.bytes);
  assertEquals(parsed.session, saved); assert(parsed.objects.length > 0 && parsed.positions.length > 0, 'actual downloaded 3MF must parse');
  assertEquals(parsed.skipped, 0, '3MF skipped geometry');
  // Independent XML/index verification: no reader float32 quantization or guessed
  // extrema registration. Ordinary mesh coordinates are documented toFixed(6).
  const xml = new TextDecoder().decode(archive.get('3D/3dmodel.model'));
  const xmlGeometry = await page.evaluate(xml => {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    if (doc.querySelector('parsererror')) throw Error('invalid 3MF XML');
    if (doc.documentElement.getAttribute('unit') !== 'millimeter') throw Error('unexpected 3MF units');
    const nodes = (e, tag) => [...e.getElementsByTagName(tag)];
    const objects = nodes(doc, 'object').map(o => {
      if (nodes(o, 'component').length) throw Error('unexpected assembly in separate ordinary export');
      const vertices = nodes(o, 'vertex').map(v => ['x', 'y', 'z'].map(k => Number(v.getAttribute(k))));
      const indices = nodes(o, 'triangle').map(t => ['v1', 'v2', 'v3'].map(k => Number(t.getAttribute(k))));
      if (vertices.some(p => p.some(v => !Number.isFinite(v))) || indices.some(t => t.some(i => !Number.isInteger(i) || i < 0 || i >= vertices.length))) throw Error('invalid XML coordinate/index');
      return { id: o.getAttribute('id'), name: o.getAttribute('name'), vertices, indices };
    });
    const items = nodes(doc, 'item').map(i => ({ id: i.getAttribute('objectid'),
      transform: (i.getAttribute('transform') ?? '1 0 0 0 1 0 0 0 1 0 0 0').trim().split(/\s+/).map(Number) }));
    return { objects, items };
  }, xml);
  const verification = await verifyXMLExport(xmlGeometry, geometry, parsed.positions);
  await Deno.writeTextFile(`${out}/export-comparison.json`, JSON.stringify(verification, null, 2));
  assert(verification.pass, '3MF XML triangle/transform/decoder mismatch; see export-comparison.json');
  // Perturb state through the real Restore control; file upload must bring back
  // explicit signatures and derive dependent IDs, not import support meshes.
  await restore();
  await (await page.$('#file')).uploadFile(sessionFile.path);
  await page.waitForFunction(() => h.io.importState().lastImportMeta?.session === 'restored', { timeout: 30000 });
  await settle();
  const after = await invariant();
  const settingsAfter = await page.evaluate(() => ({ form: h.history.sessionForm(), mode: h.settings.finMode, visible: h.settings.finsVisible }));
  assertEquals(settingsAfter, settingsBefore, 'downloaded session did not restore exact settings');
  assertEquals(after.explicit, before.explicit, 'actual file-input reload lost explicit removals');
  assert(after.ids.length > 0, 'session signatures did not resolve to current root');
  const caps = await page.evaluate(() => h.build.lastBuilt.fins.filter(f => f.traced === 'support-cap' && h.remove.removedIds.has(f.id)).map(f => f.id));
  if (value('--input')) assert(caps.length > 0, 'reloaded source lost dependent cap closure');
  return { files: [fins, full, sessionFile].map(({ path, filename, bytes }) => ({ path, filename, bytes: bytes.length })),
    before, after, settingsBefore, settingsAfter, dependentCaps: caps, session: saved, parsed3MF: { objects: parsed.objects.map(o => ({ name: o.name, tris: o.tris })), verification } };
}


// Order-independent TRIANGLE multiset, preserving winding/connectivity. Only
// cyclic corner rotations are equivalent; duplicate triangle multiplicity counts.
function roundXML(n) { return Number(n.toFixed(6)); }
function triangleKey(t) { return [0, 1, 2].map(i => [t[i], t[(i + 1) % 3], t[(i + 2) % 3]].map(p => p.join(',')).join('|')).sort()[0]; }
function triangleKeys(vertices, round = n => n) {
  assert(vertices.length % 3 === 0, 'incomplete triangle');
  const keys = [];
  for (let i = 0; i < vertices.length; i += 3) keys.push(triangleKey(vertices.slice(i, i + 3).map(p => p.slice(0, 3).map(round))));
  return keys.sort();
}
async function hashJSON(value) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value))))].map(b => b.toString(16).padStart(2, '0')).join('');
}
async function compareTriangles(actual, expected, round = n => n) {
  const a = triangleKeys(actual), e = triangleKeys(expected, round);
  const first = [];
  for (let i = 0; i < Math.max(a.length, e.length) && first.length < 3; i++) if (a[i] !== e[i]) first.push({ index: i, actual: a[i], expected: e[i] });
  return { pass: a.length === e.length && !first.length, triangles: { actual: a.length, expected: e.length }, actualHash: await hashJSON(a), expectedHash: await hashJSON(e), first };
}
async function verifyXMLExport(xml, geometry, positions) {
  const expected = [...geometry.part, ...geometry.fins].map(p => p.slice(0, 3));
  const local = [], placed = [], objects = [], transforms = [];
  const expectedTransform = [1, 0, 0, 0, 1, 0, 0, 0, 1, roundXML(geometry.bed.x / 2), roundXML(geometry.bed.y / 2), 0];
  for (const item of xml.items) {
    const o = xml.objects.find(o => o.id === item.id);
    assert(o, 'build references missing object');
    const t = item.transform;
    transforms.push({ object: o.id, actual: t, expected: expectedTransform, pass: JSON.stringify(t) === JSON.stringify(expectedTransform) });
    assert(t.length === 12 && t.every(Number.isFinite), 'invalid XML build transform');
    const soup = o.indices.flatMap(face => face.map(i => o.vertices[i]));
    local.push(...soup);
    placed.push(...soup.map(p => [0, 1, 2].map(k => p[0] * t[k] + p[1] * t[3 + k] + p[2] * t[6 + k] + t[9 + k])));
    const isFins = o.name.endsWith(' supports');
    objects.push({ id: o.id, name: o.name, ...await compareTriangles(soup, isFins ? geometry.fins : geometry.part, roundXML) });
  }
  const membership = await compareTriangles(local, expected, roundXML);
  const decoded = Array.from({ length: positions.length / 3 }, (_, i) => Array.from(positions.slice(i * 3, i * 3 + 3)));
  const decoder = await compareTriangles(decoded, placed.map(p => p.map(Math.fround)));
  // Raw continuous residuals are evidence, NOT a looser acceptance tolerance.
  const rawByKey = new Map();
  for (let i = 0; i < expected.length; i += 3) {
    const t = expected.slice(i, i + 3), key = triangleKey(t.map(p => p.map(roundXML)));
    if (!rawByKey.has(key)) rawByKey.set(key, []);
    rawByKey.get(key).push(t);
  }
  let maxXMLResidual = 0, maxFloat32Residual = 0, maxXMLWitness = null, maxFloat32Witness = null;
  for (let i = 0; i < local.length; i += 3) {
    const t = local.slice(i, i + 3), e = rawByKey.get(triangleKey(t))?.pop();
    if (!e) continue;
    const shift = [0, 1, 2].find(r => t.every((p, j) => p.every((v, k) => v === roundXML(e[(j + r) % 3][k]))));
    if (shift === undefined) continue;
    for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) {
      const residual = t[j][k] - e[(j + shift) % 3][k];
      if (Math.abs(residual) > maxXMLResidual) { maxXMLResidual = Math.abs(residual); maxXMLWitness = { triangle: i / 3, corner: j, axis: k, xml: t[j][k], expected: e[(j + shift) % 3][k], residual }; }
    }
  }
  placed.forEach((p, i) => p.forEach((v, k) => {
    const residual = Math.fround(v) - v;
    if (Math.abs(residual) > maxFloat32Residual) { maxFloat32Residual = Math.abs(residual); maxFloat32Witness = { vertex: i, axis: k, xmlPlaced: v, float32: Math.fround(v), residual }; }
  }));
  // Reproduce the obsolete extrema/bin failure, but never use it for acceptance.
  const minima = vs => vs.reduce((lo, p) => lo.map((v, k) => Math.min(v, p[k])), [Infinity, Infinity, Infinity]);
  const loA = minima(decoded), loE = minima(expected), oldShift = loA.map((v, k) => v - loE[k]);
  const bins = vs => vs.map(p => p.map(v => Math.round(v * 1000)).join(',')).sort();
  const a = bins(decoded.map(p => p.map((v, k) => v - oldShift[k]))), e = bins(expected), firstBins = [];
  let differingBins = 0;
  a.forEach((v, i) => { if (v !== e[i]) { differingBins++; if (firstBins.length < 3) firstBins.push({ index: i, actual: v, expected: e[i] }); } });
  // Negative controls use the SAME strict comparator; connectivity swap keeps
  // the complete vertex multiset unchanged, exposing the old check's blind spot.
  const rounded = expected.map(p => p.map(roundXML));
  const moved = structuredClone(rounded); moved[0][0] += .000001;
  const connected = structuredClone(rounded);
  const other = connected.findIndex((p, i) => i >= 3 && p.join(',') !== connected[0].join(','));
  assert(other >= 3, 'no connectivity control candidate');
  [connected[0], connected[other]] = [connected[other], connected[0]];
  const controls = {};
  for (const [name, soup] of Object.entries({ missingTriangle: rounded.slice(3), movedGeometry: moved, changedConnectivity: connected })) {
    const result = await compareTriangles(soup, rounded);
    assert(!result.pass, `comparator accepted ${name}`); controls[name] = result;
  }
  const pass = xml.items.length === 2 && xml.objects.length === 2 && objects.every(o => o.pass) && transforms.every(t => t.pass) && membership.pass && decoder.pass;
  return { pass, precision: 'exact toFixed(6) local XML triangle membership; actual XML transforms; exact Float32 decoder triangles', objects, transforms, membership, decoder,
    residuals: { maxXMLResidual, maxXMLWitness, maxFloat32Residual, maxFloat32Witness },
    obsoleteBins: { guessedTranslation: oldShift, differingBins, first: firstBins }, controls };
}
