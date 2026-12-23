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

Deno.test('traced UI: Curved walls says it switches Full coverage\'s layout, and its "dropped" line is true', async () => {
  const tip = tipOf('curved-walls-fld');
  assert(/swaps its long fins for walls under each overhang region/.test(tip), `the tooltip hides the switch: ${tip}`);
  const said = 'Curved walls: straight walls do better than curves here, so Full coverage built straight walls under each overhang region. Untick Curved walls for its long fins, or switch to Auto for curves.';
  const src = await Deno.readTextFile(new URL('../web/ui/readout.js', import.meta.url));
  assert(src.includes(said), 'web/ui/readout.js no longer says this; update the key');
  for (const lang of ['nl', 'de', 'pt', 'zh', 'ar']) {
    const { default: dict } = await import(`../web/i18n/${lang}.js`);
    assert(dict[said] && dict[said] !== said, `${lang}: missing the Curved walls line`);
  }
});

Deno.test('traced UI: Separate walls says it switches Full coverage\'s layout, in every locale and the plugins', async () => {
  const tip = tipOf('separate-walls-fld'), said = 'Full coverage then stands walls under each overhang region instead of its long fins.';
  assert(tip?.endsWith(said), `the tooltip hides the switch: ${tip}`);
  assert(schema.options.find((o) => o.key === 'separateWalls').tooltip.includes(said), "the plugins' dialog doesn't say it");
  for (const lang of ['nl', 'de', 'pt', 'zh', 'ar']) {
    const { default: dict } = await import(`../web/i18n/${lang}.js`);
    assert(dict[tip] && dict[tip] !== tip, `${lang}: missing the Separate walls tooltip`);
  }
});
