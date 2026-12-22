// Wavy fins' box, its tooltip and the readout's count are translated in every locale, and
// every key still matches the English the page shows.
import { assert } from './_util.js';

const KEYS = {
  'web/index.html': ['Wavy fins', 'Bend straight fins into a gentle wave below the tip, like corrugated card, so tall ones sway less as they print, for about 5% more plastic. The top edge that holds the part stays straight. Fins that are short, low, already curved or in a tight spot stay flat.'],
  'web/ui/readout.js': ['{n} wavy'],
};

Deno.test('wavy i18n: every new string is in the source and every locale', async () => {
  for (const [file, keys] of Object.entries(KEYS)) {
    const src = await Deno.readTextFile(new URL(`../${file}`, import.meta.url));
    for (const k of keys) assert(src.includes(k), `${file} no longer says "${k}"; update the key`);
  }
  for (const lang of ['de', 'nl', 'pt', 'zh', 'ar']) {
    const { default: dict } = await import(`../web/i18n/${lang}.js`);
    for (const k of Object.values(KEYS).flat()) assert(typeof dict[k] === 'string' && dict[k].length, `${lang} is missing "${k}"`);
  }
});
