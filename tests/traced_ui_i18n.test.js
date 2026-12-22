// Auto's traced fins (fins/traced.js) changed what two controls do: the Wide-face
// coverage slider sets the fin spacing, Curved walls is Full coverage's alone, and
// Brace tall walls ties Auto's fins with cross fins.
// Their tooltips say so in every locale, and the plugins' dialog says the same.
import { assert } from './_util.js';
import schema from '../plugins/shared/engine/options.json' with { type: 'json' };

const html = await Deno.readTextFile(new URL('../web/index.html', import.meta.url));
const tipOf = (id) => html.match(new RegExp(`id="${id}"[^>]*title="([^"]+)"|title="([^"]+)"[^>]*id="${id}"`))?.slice(1).find(Boolean);

Deno.test('traced UI: the spacing and Curved walls tooltips are translated in every locale', async () => {
  const tall = html.match(/title="(Walls taller than the selected height are braced[^"]+)"/)?.[1];
  const keys = [tipOf('coverage-fld'), tipOf('curved-walls-fld'), tall];
  assert(keys.every(Boolean), 'a tooltip went missing from index.html');
  assert(/9 mm/.test(keys[0]) && /Full coverage/.test(keys[1]), `stale tooltips: ${keys.join(' | ')}`);
  assert(schema.options.find((o) => o.key === 'coverage').tooltip === keys[0], "the plugins' dialog says something else");
  for (const lang of ['nl', 'de', 'pt', 'zh', 'ar']) {
    const { default: dict } = await import(`../web/i18n/${lang}.js`);
    for (const key of keys) assert(dict[key] && dict[key] !== key, `${lang}: missing ${key.slice(0, 40)}`);
  }
});

Deno.test('traced UI: the Long walls and Full coverage tooltips say what Full does on traced fins', async () => {
  const rows = tipOf('long-walls-fld');
  assert(rows && /what its fins leave bare/.test(rows) && !/ first/.test(rows), `stale Long walls tooltip: ${rows}`);
  assert(schema.options.find((o) => o.key === 'longWalls').tooltip === rows, "the plugins' dialog says something else");
  const mode = schema.options.find((o) => o.key === 'mode').tooltip;
  assert(/Full coverage: Auto's fins, a fin under each free edge/.test(mode), `stale mode tooltip: ${mode}`);
  for (const lang of ['nl', 'de', 'pt', 'zh', 'ar']) {
    const { default: dict } = await import(`../web/i18n/${lang}.js`);
    assert(dict[rows] && dict[rows] !== rows, `${lang}: missing the Long walls tooltip`);
  }
});
