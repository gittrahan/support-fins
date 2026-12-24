import { assert } from './_util.js';

Deno.test('Section view print layers: on the page and translated in every locale', async () => {
  const html = await Deno.readTextFile(new URL('../web/index.html', import.meta.url));
  for (const key of ['Print layers',
    'Cut level at the top of one print layer and step through them, at your Layer height and First layer.']) {
    assert(html.includes(key), `web/index.html no longer says: ${key}`);
    for (const lang of ['de', 'nl', 'pt', 'zh', 'ar']) {
      const { default: dict } = await import(`../web/i18n/${lang}.js`);
      assert(dict[key] && dict[key] !== key, `${lang}: missing ${key}`);
    }
  }
});
