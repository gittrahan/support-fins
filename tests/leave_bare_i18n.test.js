// Leave bare (local issue 084): every string it shows is in the source and
// translated in every locale, and its button sits in the Remove fins row.
import { assert } from 'jsr:@std/assert';

const read = (f) => Deno.readTextFile(new URL(`../${f}`, import.meta.url));
const KEYS = {
  'web/ui/leavebare.js': ['Leave bare', 'Click an overhang — Esc done'],
  'web/ui/part.js': ['Lavender: overhangs you marked Leave bare', '{n} left bare'],
  'web/ui/readout.js': ['none: every overhang is marked Leave bare',
    '{n} overhangs marked Leave bare print with no support ({area} mm²) — click one again with Leave bare to support it'],
  'web/index.html': ['Click an overhang that prints fine without support: Auto places nothing under it and builds the rest around it. Click it again to support it. Esc or right-click cancels.'],
};

Deno.test('leave bare strings: in the source, and translated in every locale', async () => {
  for (const [file, keys] of Object.entries(KEYS)) {
    const src = await read(file);
    for (const key of keys) {
      assert(src.includes(key), `${file} no longer says: ${key}`);
      for (const lang of ['de', 'nl', 'pt', 'zh', 'ar']) {
        const dict = (await import(`../web/i18n/${lang}.js`)).default;
        assert(dict[key] && dict[key] !== key, `${lang}: missing ${key}`);
      }
    }
  }
});

Deno.test('leave bare button sits in the Remove fins row', async () => {
  const html = await read('web/index.html');
  const row = html.slice(html.indexOf('id="remove-fins-controls"'));
  const end = row.indexOf('</div>');
  const btn = row.indexOf('id="leave-bare-toggle"');
  assert(btn > 0 && btn < end, 'leave-bare-toggle is not in the Remove fins row');
});
