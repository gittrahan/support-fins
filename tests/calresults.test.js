// Calibrate > Apply test print results (web/calresults.js): a result sets the setting its
// print is for, and nothing else.
import { WEB, assert } from './_util.js';
import { RESULTS, resultSettings } from '../web/calresults.js';

const html = await Deno.readTextFile(new URL('index.html', WEB));
const options = (id) => {
  const s = html.slice(html.indexOf(`<select id="${id}"`));
  return [...s.slice(0, s.indexOf('</select>')).matchAll(/<option value="([^"]*)"/g)].map((m) => m[1]);
};
const same = (a, b) => assert(JSON.stringify(a) === JSON.stringify(b), `${JSON.stringify(a)} != ${JSON.stringify(b)}`);

Deno.test('test print results: nothing picked sets nothing, one picked sets only its own', () => {
  same(resultSettings({ angle: '', gap: '', grip: '', pad: '', cutout: '' }), {});
  same(resultSettings({ angle: '', gap: '2' }), { gap: '2' });
  same(resultSettings({ grip: 'off' }), { tines: false });
  same(resultSettings({ grip: '0' }), { tines: true, 'tine-density': '0' });
  same(resultSettings({ pad: '0' }), { 'bed-pad': 'custom', 'pad-h': '0.2', 'pad-gap': '0', 'pad-grip': '0', 'pad-margin': '4' });
});

Deno.test('test print results: every choice is one its setting takes, and starts at No change', () => {
  for (const k of Object.keys(RESULTS)) {
    const [first, ...rest] = options(`cal-${k}`);
    assert(first === '' && rest.length > 1, `#cal-${k} does not start at No change`);
    for (const v of rest) {
      for (const [id, val] of Object.entries(RESULTS[k](v))) {
        if (typeof val === 'boolean') continue;
        const tag = html.match(new RegExp(`<(select|input)[^>]*id="${id}"[^>]*>`))[0];
        if (tag.startsWith('<select')) { assert(options(id).includes(val), `#${id} has no ${val}`); continue; }
        const num = (a) => Number(tag.match(new RegExp(` ${a}="([^"]+)"`))[1]);
        assert(+val >= num('min') && +val <= num('max'), `#${id}: ${val} is out of range`);
      }
    }
  }
});

Deno.test('test print results: the pad gaps are the ones on the print', async () => {
  const gen = await Deno.readTextFile(new URL('../prototype/calibration/pad/gen.py', import.meta.url));
  same(options('cal-pad').slice(1).map(Number), JSON.parse(gen.match(/^GAPS = (\[[^\]]*\])/m)[1]));
});

Deno.test('test print results: translated in every locale', async () => {
  const s = html.slice(html.indexOf('id="cal-results"'));
  const keys = [...s.slice(0, s.indexOf('</details>')).matchAll(/data-i18n="([^"]+)"/g)].map((m) => m[1]);
  assert(keys.length > 8, `only ${keys.length} strings found`);
  for (const key of [...keys, 'Applied ✓']) {
    for (const lang of ['de', 'nl', 'pt', 'zh', 'ar']) {
      const { default: dict } = await import(`../web/i18n/${lang}.js`);
      assert(dict[key], `${lang}: missing ${key}`);
    }
  }
});
