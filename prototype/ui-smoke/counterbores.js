/** Bridge counterbores (#504) in the page: the cut, the box, the readout, the
 * build, a turn, the layer fields, fins off, unticked, a plate switch and undo.
 * deno run -A prototype/ui-smoke/counterbores.js        (SHOT=<dir> saves screenshots)
 * Uses the committed fixture tests/fixtures/counterbore_down.stl; run serially with
 * other Chrome smoke checks.
 */
import puppeteer from 'npm:puppeteer-core@24';
import { serveDir } from 'jsr:@std/http@1/file-server';
import { assert, assertEquals } from 'jsr:@std/assert';
import { readSTL } from '../../web/stl.js';

const web = new URL('../../web/', import.meta.url).pathname;
const soup = readSTL(Deno.readFileSync(new URL('../../tests/fixtures/counterbore_down.stl', import.meta.url)));
const shots = Deno.env.get('SHOT');
const server = Deno.serve({ port: 0, hostname: '127.0.0.1', onListen() {} },
  (req) => serveDir(req, { fsRoot: web, quiet: true }));
const browser = await puppeteer.launch({
  executablePath: Deno.env.get('CHROME') ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true, args: ['--use-angle=metal', '--enable-webgl', '--ignore-gpu-blocklist'],
  defaultViewport: { width: 1400, height: 900 },
});
const errors = [];
let page;
const change = (id, value, event = 'change') => page.evaluate((id, value, event) => {
  const e = document.getElementById(id);
  if (e.type === 'checkbox') e.checked = value; else e.value = value;
  e.dispatchEvent(new Event(event, { bubbles: true }));
}, id, value, event);
const click = (id) => page.evaluate((id) => document.getElementById(id).click(), id);
const settle = async () => {
  await page.waitForFunction(() => !window.h.build.buildPending(), { timeout: 30000 });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 50))));
  await page.waitForFunction(() => !window.h.build.buildPending(), { timeout: 30000 });
};
const state = () => page.evaluate(() => {
  const { part, topology, lastResult } = h.part;
  const g = h.exp.buildExportGeometry();
  return {
    faces: topology.nFaces,
    stepped: !!part.userData.step,
    box: !document.getElementById('step-bores-fld').hidden,
    finsLine: document.getElementById('s-fins').textContent,
    finsWarn: document.getElementById('s-fins').classList.contains('warn'),
    line: document.getElementById('s-bores').hidden ? '' : document.getElementById('s-bores').textContent,
    regions: lastResult.regions.length,
    fins: h.build.lastBuilt?.fins?.length ?? null,
    unserved: h.build.lastBuilt?.unserved ?? null,
    exported: g ? g.partTris.length / 3 : null,
    // the layer grid the cut was made on
    grid: part.userData.step ? JSON.parse(part.userData.step.key)[1] : null,
  };
});
const shot = async (name) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };

try {
  page = await browser.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warn') errors.push(m.text()); });
  await page.goto(`http://127.0.0.1:${server.addr.port}/`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__sf);
  await page.evaluate(async () => {
    window.h = { THREE: await import('three'), part: await import('./ui/part.js'),
      build: await import('./ui/finbuild.js'), exp: await import('./ui/export.js'),
      i18n: await import('./ui/i18n.js'), plates: await import('./ui/plates.js'),
      history: await import('./ui/history.js') };
    h.i18n.setLanguage('en');
  });
  await page.evaluate((soup) => {
    const g = new h.THREE.BufferGeometry();
    g.setAttribute('position', new h.THREE.Float32BufferAttribute(soup, 3));
    h.part.setPart(g, 'counterbore_down.stl');
  }, Array.from(soup));
  const modelled = (await state()).faces;
  let s = await state();
  assert(!s.stepped && !s.box, 'fins off: as modelled, no box');

  await click('fins-toggle'); await settle();
  s = await state();
  assert(s.stepped, 'fins on: cut');
  assert(s.faces !== modelled, 'the live topology is the cut one');
  assert(s.box, 'the box shows');
  assertEquals(s.line, '1 bridged in steps');
  assertEquals(s.regions, 0, 'no overhang left');
  assertEquals(s.fins, 0, 'no fins');
  assert(!s.unserved, `nothing bare (unserved ${s.unserved})`);
  assertEquals(s.exported, s.faces, 'the export carries the cut part');
  assertEquals(s.finsLine, 'none needed: counterbore bridged in steps');
  assert(!s.finsWarn, 'not a warning');
  await shot('stepped');
  console.log('PASS cut on, readout, no fins, export carries it');

  // a turn: as modelled while tilted, cut again back upright
  await page.evaluate(() => { h.part.part.quaternion.setFromAxisAngle(new h.THREE.Vector3(1, 0, 0), Math.PI / 6); h.part.shade(); });
  await settle(); s = await state();
  assert(!s.stepped && !s.box && s.faces === modelled, 'tilted: as modelled');
  assert(s.fins > 0, 'tilted: fins under the tilted overhang');
  await page.evaluate(() => { h.part.part.quaternion.identity(); h.part.shade(); });
  await settle(); s = await state();
  assert(s.stepped && s.fins === 0, 'upright again: cut again');
  console.log('PASS a turn puts it back, the release cuts again');

  // the layer fields move the steps
  const debounce = () => new Promise((r) => setTimeout(r, 800));
  await change('first-layer', '0.3', 'input'); await debounce(); await settle(); s = await state();
  assert(s.stepped && s.grid.levels?.[1] === 0.3, `first layer 0.3: cut on its grid (${JSON.stringify(s.grid)})`);
  await change('first-layer', '0.2', 'input'); await debounce(); await settle(); s = await state();
  assert(s.stepped && s.grid.levels === null, 'first layer 0.2: the uniform grid');

  // unticked: as modelled, the line says so; ticked again: cut
  await change('step-bores', false); await settle(); s = await state();
  assert(!s.stepped && s.box && s.faces === modelled, 'unticked: as modelled, the box stays');
  assertEquals(s.line, '1 as modelled');
  assert(s.unserved >= 1, 'unticked: the ring is bare in Auto, as on main');
  await shot('unticked');
  await page.evaluate(() => h.history.undo()); await settle(); s = await state();
  assert(s.stepped, `undo ticks it again (${JSON.stringify(s)})`);
  console.log('PASS layer fields, untick, undo');

  // fins off: as modelled
  await click('fins-toggle'); await settle(); s = await state();
  assert(!s.stepped && s.faces === modelled, 'fins off: as modelled');
  await click('fins-toggle'); await settle(); s = await state();
  assert(s.stepped, 'fins on: cut');

  // another plate and back: the cut comes back with the model
  await page.evaluate(() => h.plates.addPlate()); await settle();
  await page.evaluate(() => h.plates.switchPlate(0)); await settle(); s = await state();
  assert(s.stepped && s.fins === 0 && s.line === '1 bridged in steps', `plate switch: ${JSON.stringify(s)}`);
  console.log('PASS fins off, plate switch');

  assertEquals(errors, [], 'console errors');
  console.log('PASS no console errors');
} finally {
  await browser.close();
  await server.shutdown();
}
