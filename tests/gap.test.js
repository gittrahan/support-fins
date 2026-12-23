// The Support gap in whole layers (web/gap.js): the only air a slicer can leave.
import { assert } from './_util.js';
import { gapChoice, gapFits, gapMm, GAP_LAYERS, wholeGap } from '../web/gap.js';

// The slicer's rule: a layer is printed where its MIDDLE is inside the solid. Empty layers
// between a wall ending `gap` under a flat underside at `under` and the part's first layer.
// Checked against PrusaSlicer 2.9.6 and OrcaSlicer 2.5.2 G-code, which gave these counts.
function emptyLayers(under, gap, h, first = 0.2) {
  let n = 0;
  for (let i = 1; ; i++) {
    const mid = first + (i - 0.5) * h;
    if (mid >= under - 1e-6) return n;
    if (mid > under - gap - 1e-6) n++;
  }
}
const LAYERS = [0.08, 0.12, 0.16, 0.2, 0.24, 0.28, 0.32, 0.6];
const UNDERS = Array.from({ length: 97 }, (_, i) => 10 + i * 0.0061);

Deno.test('every choice prints as its own number of empty layers, wherever the overhang is', () => {
  for (const h of LAYERS) for (const n of GAP_LAYERS) for (const u of UNDERS) {
    const got = emptyLayers(u, gapMm(String(n), h), h);
    assert(got === n, `${n} layers at ${h} printed ${got} under ${u}`);
  }
  // what the mm field did: its default welded at 0.28 layers, depending on the height
  const old = new Set(UNDERS.map((u) => emptyLayers(u, 0.2, 0.28)));
  assert(old.has(0) && old.has(1), `0.2 mm at 0.28 layers: ${[...old]}`);
});

Deno.test('Auto stays near 0.2 mm, never under one layer', () => {
  const want = { 0.08: 0.24, 0.12: 0.24, 0.16: 0.16, 0.2: 0.2, 0.24: 0.24, 0.28: 0.28, 0.32: 0.32, 0.6: 0.6 };
  for (const [h, mm] of Object.entries(want)) assert(gapMm('auto', Number(h)) === mm, `Auto at ${h}: ${gapMm('auto', Number(h))}, not ${mm}`);
  assert(gapMm('auto', 0.2) === 0.2 && gapMm('3', 0.2) === 0.6, 'exact mm, no 0.6000000000000001');
  assert(wholeGap(0.3, 0.2) === 0.4, 'halfway goes up');
});

Deno.test('a count over 0.6 mm is not offered; one layer always is', () => {
  assert(GAP_LAYERS.every((n) => gapFits(n, 0.2)), 'all three at 0.2');
  assert(gapFits(2, 0.28) && !gapFits(3, 0.28), '0.28: two at most');
  assert(gapFits(1, 0.6) && !gapFits(2, 0.6), '0.6: one');
});

Deno.test('a gap saved in mm comes back as layers', () => {
  const rows = [['0.2', 0.2, 'auto'], ['0.2', 0.28, 'auto'], ['0.1', 0.2, '1'], ['0.3', 0.2, '2'], ['0.4', 0.2, '2'],
    ['0.4', 0.08, '3'], ['0.4', 0.28, '1'], ['auto', 0.2, 'auto'], ['3', 0.2, '3'],
    ['', 0.2, null], ['7', 0.2, null], ['x', 0.2, null], [null, 0.2, null], ['0.3', NaN, null]];
  for (const [saved, h, want] of rows) assert(gapChoice(saved, h) === want, `${saved} at ${h}: ${gapChoice(saved, h)}, not ${want}`);
});

Deno.test('Support gap field: translated in every locale', async () => {
  const read = (p) => Deno.readTextFile(new URL(`../web/${p}`, import.meta.url));
  const html = await read('index.html'), cal = await read('ui/calibrate.js');
  const tip = (pic, id) => html.match(new RegExp(`<label[^>]*data-tip-pic="${pic}"[^>]*title="([^"]+)"[^>]*>(?:(?!</label>)[\\s\\S])*id="${id}"`))?.[1];
  const how = cal.match(/how: '(Ledges held (?:[^'\\]|\\.)*)'/)?.[1];
  const keys = [tip('gap', 'gap'), tip('layer-height', 'layer-height'), how, 'Support gap', 'Auto ({mm} mm)', '{n} layer ({mm} mm)', '{n} layers ({mm} mm)'];
  assert(keys.every(Boolean), `not found on the page: ${JSON.stringify(keys)}`);
  for (const lang of ['nl', 'de', 'pt', 'zh', 'ar']) {
    const { default: dict } = await import(`../web/i18n/${lang}.js`);
    for (const key of keys) {
      const v = dict[key];
      // German's Auto reads the same as English's
      assert(v && (v !== key || (lang === 'de' && key.startsWith('Auto'))), `${lang}: missing ${key}`);
      if (key.includes('{mm}')) for (const s of typeof v === 'object' ? Object.values(v) : [v]) assert(s.includes('{mm}'), `${lang}: ${key} drops the mm`);
    }
  }
});
