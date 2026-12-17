// The "tall and thin" note (web/slender.js, GitHub #541): shown for a part that has no
// overhang but may wobble, so the page names Sway braces. Translated in every locale.
import { block, blockTopo, rotX, assert } from './_util.js';
import { isTallThin, planWidth } from '../web/slender.js';

const ID = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const yaw = (d) => { const c = Math.cos(d * Math.PI / 180), s = Math.sin(d * Math.PI / 180); return [c, s, 0, -s, c, 0, 0, 0, 1]; };

Deno.test('slender: a standing lithophane is tall and thin, turned on the plate or not', () => {
  const litho = blockTopo(0, 3.2, 0, 85, 0, 113.3);
  for (const d of [0, 17, 45, 90]) assert(isTallThin(litho, yaw(d), 113.3), `missed at yaw ${d}`);
  assert(Math.abs(planWidth(litho, ID, 0) - 3.2) < 1e-6, 'width is not the plate thickness');
});

Deno.test('slender: a post is; a cube, a short strip and a plate lying flat are not', () => {
  assert(isTallThin(blockTopo(-20, 20, -15, 15, 0, 150), ID, 150), 'the 40 x 30 x 150 post');
  assert(!isTallThin(blockTopo(0, 100, 0, 100, 0, 100), ID, 100), 'a cube');
  assert(!isTallThin(blockTopo(0, 2, 0, 50, 0, 40), ID, 40), 'a 40 mm strip');
  assert(!isTallThin(blockTopo(0, 85, 0, 3.2, 0, 113.3), rotX(90), 3.2), 'the lithophane lying flat');
});

Deno.test('slender: a fine round part is measured right, whatever its mesh period', () => {
  for (const [seg, rings] of [[500, 2000], [250, 2000]]) {   // every nth corner read one line down these
    const pos = new Float32Array(seg * rings * 18);
    const p = (i, j) => [40 * Math.cos(2 * Math.PI * i / seg), 40 * Math.sin(2 * Math.PI * i / seg), 100 * j / rings];
    let o = 0;
    for (let j = 0; j < rings; j++) for (let i = 0; i < seg; i++) {
      for (const v of [p(i, j), p(i + 1, j), p(i + 1, j + 1), p(i, j), p(i + 1, j + 1), p(i, j + 1)]) { pos.set(v, o); o += 3; }
    }
    assert(!isTallThin({ pos }, ID, 100), `an 80 mm wide cylinder, ${seg} x ${rings}`);
  }
});

Deno.test('slender: a coarse wide base under a detailed thin figure counts', () => {
  const fine = [];
  for (let k = 0; k < 20000; k++) fine.push(5 * Math.sin(k), 5 * Math.cos(k * 1.7), 10 + 90 * ((k * 0.618) % 1));
  const base = block(-40, 40, -40, 40, 0, 10);
  assert(!isTallThin({ pos: Float32Array.from([...fine, ...base]) }, ID, 100), 'the 80 mm base was missed');
  assert(isTallThin({ pos: Float32Array.from(fine) }, ID, 100), 'the bare figure is thin');
});

Deno.test('slender note: on the page and in every locale', async () => {
  const read = (f) => Deno.readTextFile(new URL(`../web/${f}`, import.meta.url));
  const KEY = 'Tall and thin, so it may wobble as it prints. To hold it steady, add fins and turn on {sway} under {more}.';
  assert((await read('ui/part.js')).includes(KEY), 'web/ui/part.js no longer says it; update the key');
  assert((await read('index.html')).includes('id="s-sway-note"'), 'the note element is gone');
  for (const lang of ['de', 'nl', 'pt', 'zh', 'ar']) {
    const { default: dict } = await import(`../web/i18n/${lang}.js`);
    assert(dict[KEY]?.includes('{sway}') && dict[KEY].includes('{more}'), `${lang} is missing it`);
  }
});
