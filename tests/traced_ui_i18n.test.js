// Auto's traced fins (fins/traced.js) changed what two controls do: the Wide-face
// coverage slider sets the fin spacing, and Curved walls is Full coverage's alone.
// Their tooltips say so in every locale, and the plugins' dialog says the same.
import { assert } from './_util.js';
import schema from '../plugins/shared/engine/options.json' with { type: 'json' };

const html = await Deno.readTextFile(new URL('../web/index.html', import.meta.url));
const tipOf = (id) => html.match(new RegExp(`id="${id}"[^>]*title="([^"]+)"|title="([^"]+)"[^>]*id="${id}"`))?.slice(1).find(Boolean);

Deno.test('traced UI: the spacing and Curved walls tooltips are translated in every locale', async () => {
  const keys = [tipOf('coverage-fld'), tipOf('curved-walls-fld')];
  assert(keys.every(Boolean), 'a tooltip went missing from index.html');
  assert(/9 mm/.test(keys[0]) && /Full coverage/.test(keys[1]), `stale tooltips: ${keys.join(' | ')}`);
  assert(schema.options.find((o) => o.key === 'coverage').tooltip === keys[0], "the plugins' dialog says something else");
  for (const lang of ['nl', 'de', 'pt', 'zh', 'ar']) {
    const { default: dict } = await import(`../web/i18n/${lang}.js`);
    for (const key of keys) assert(dict[key] && dict[key] !== key, `${lang}: missing ${key.slice(0, 40)}`);
  }
});
