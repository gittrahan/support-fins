// Home (the view cube) goes back to the starting view, zoomed to fit the plate's
// models: its tooltip says so in the code and in every locale.
import { assert } from 'jsr:@std/assert';

const KEY = 'Home view: front right, from above, zoomed to fit.';

Deno.test('home view i18n: the tooltip is in the code and in every locale', async () => {
  const src = await Deno.readTextFile(new URL('../web/ui/viewcube.js', import.meta.url));
  assert(src.includes(`t('${KEY}')`), `web/ui/viewcube.js no longer says: ${KEY}`);
  for (const lang of ['de', 'nl', 'pt', 'zh', 'ar']) {
    const { default: dict } = await import(`../web/i18n/${lang}.js`);
    assert(dict[KEY] && dict[KEY] !== KEY, `${lang} is missing: ${KEY}`);
  }
});
