import { assert, assertEquals } from 'jsr:@std/assert';

// Bridge counterbores (#504, ui/counterbores.js): the box, its tip, and the readout
// line, in every locale, with each plural category and placeholder.
const keys = [
  'Bridge counterbores',
  'flat, nothing to clean up',
  'A counterbore that opens downward gets two one-layer steps cut into its ceiling: a slot across the recess, then a rectangle round the hole. The slicer prints them as bridges, so the ceiling comes out flat with no supports and nothing to clean up. This changes the part by those two layers. Untick to keep the part as modelled.',
  'Counterbores',
  '{n} bridged in steps',
  '{n} as modelled',
  'none needed: counterbores bridged in steps',
  'Downward counterbores: the first layer over each ceiling is a slot across the recess and the next a rectangle round the hole, so they print as bridges, flat, with nothing to clean up.',
];

Deno.test('counterbore strings cover every locale, plural category and placeholder', async () => {
  const html = await Deno.readTextFile(new URL('../web/index.html', import.meta.url));
  for (const key of keys.slice(0, 4)) assert(html.includes(key), `the page lost ${key}`);
  for (const lang of ['nl', 'de', 'pt', 'zh', 'ar']) {
    const { default: dict } = await import(`../web/i18n/${lang}.js`);
    for (const key of keys) {
      const entry = dict[key];
      assert(entry, `${lang}: missing ${key}`);
      if (typeof entry === 'object') {
        for (const category of new Intl.PluralRules(lang).resolvedOptions().pluralCategories) {
          assert(entry[category], `${lang}: missing ${category} for ${key}`);
        }
      }
      for (const value of typeof entry === 'string' ? [entry] : Object.values(entry)) {
        assert(value && value !== key, `${lang}: untranslated ${key}`);
        assertEquals([...value.matchAll(/\{\w+\}/g)].map((m) => m[0]).sort(),
          [...key.matchAll(/\{\w+\}/g)].map((m) => m[0]).sort(), `${lang}: placeholders`);
      }
    }
  }
});
