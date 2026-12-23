// Keep out (local issue 084): every string it shows is in the source and translated in
// every locale, and its button sits in the Remove fins row.
import { assert } from 'jsr:@std/assert';

const read = (f) => Deno.readTextFile(new URL(`../${f}`, import.meta.url));
const KEYS = {
  'web/ui/keepout.js': ['Keep out', 'Drag a box — Esc done'],
  'web/ui/readout.js': ['{area} mm² of overhang over your Keep out areas has no support: no fin could reach it from beside them',
    'tilting the part cleared your Keep out areas — Undo brings both back'],
  'web/index.html': ['Drag a rectangle on the plate and no fin or brace stands in it, at any height. Fins beside it still hold the overhang they can reach. Click one to remove it. Tilting the part clears them. Esc or right-click cancels.'],
};

Deno.test('keep out strings: in the source, and translated in every locale', async () => {
  for (const [file, keys] of Object.entries(KEYS)) {
    const src = await read(file);
    for (const key of keys) {
      assert(src.includes(key), `${file} no longer says: ${key}`);
      for (const lang of ['de', 'nl', 'pt', 'zh', 'ar']) {
        const dict = (await import(`../web/i18n/${lang}.js`)).default;
        assert(dict[key] && dict[key] !== key, `${lang}: missing ${key}`);
        assert(key.includes('{area}') === dict[key].includes('{area}'), `${lang}: lost {area} in ${key}`);
      }
    }
  }
});

Deno.test('keep out button sits in the Remove fins row', async () => {
  const html = await read('web/index.html');
  const row = html.slice(html.indexOf('id="remove-fins-controls"'));
  const btn = row.indexOf('id="keep-out-toggle"');
  assert(btn > 0 && btn < row.indexOf('</div>'), 'keep-out-toggle is not in the Remove fins row');
});
