// Every string the page shows is translated in every locale (tests/_i18n_strings.js reads
// them off the source), and a translation keeps the string's {placeholders}. The per-feature
// *_i18n tests pin their own strings; this one catches the string nobody wrote a test for.
import { assert, assertEquals } from 'jsr:@std/assert';
import { norm } from '../web/ui/i18n.js';
import { bareLabels, pageStrings, untranslatedLabels } from './_i18n_strings.js';

const LANGS = ['de', 'nl', 'pt', 'zh', 'ar'];
// Names, the same in every language.
const NAMES = new Set(['OrcaSlicer', 'Orca Cloud', 'PrusaSlicer', 'Cura', 'Fusion', 'Blender', 'FreeCAD',
  'SolidWorks', 'SolidCraft', 'Rhino', 'Onshape', 'MCP server', 'Fusion 360', 'Ko-fi']);

const load = async (lang) => {
  const { default: dict } = await import(`../web/i18n/${lang}.js`);
  return Object.fromEntries(Object.entries(dict).map(([k, v]) => [norm(k), v]));
};
// t()'s own lookup: quotes and dashes normalised, a closing full stop optional
const find = (dict, key) => {
  const k = norm(key);
  return dict[k] ?? (k.endsWith('.') ? dict[k.slice(0, -1).trim()] : dict[`${k}.`]);
};
const translated = (dict, { key, plural }) => (plural
  ? typeof (dict[norm(plural)] ?? dict[norm(key)]) === 'object' || (!!find(dict, key) && !!find(dict, plural))
  : !!find(dict, key));

const { strings, unreadable } = pageStrings();

// Said in English everywhere: their numbers are built in, so there is no key to translate.
// gusset.js's refused() shows the way out (`why` with {placeholders}, and `params`).
const ENGLISH_ONLY = ['wall too short — ', 'curve too tight — ', 'that face only reaches ', 'this side only starts ', 'the part is only '];

Deno.test('i18n: no new message with ${values} built in', () => {
  assertEquals(unreadable.filter((s) => !ENGLISH_ONLY.some((k) => s.includes(k))), [], 'use t("… {name}", { name }), so it can be translated');
  assertEquals(ENGLISH_ONLY.filter((k) => !unreadable.some((s) => s.includes(k))), [], 'translatable now: take it off the list');
});

Deno.test('i18n: the strings are read off calls, lists, engine reasons and the page', () => {
  assert(strings.length > 650, `only ${strings.length} strings found: the reader has gone blind`);
  const keys = new Set(strings.flatMap((s) => [s.key, s.plural]));
  for (const k of [
    'No supports needed this way up.',                                          // clearnote.js
    'Hide findings',                                                            // t(x ? 'a' : 'b')
    '{n} support fins',                                                         // tn()
    'every wall that reaches these overhangs would fuse to the part — rotate, or switch to Draw and place one by hand',   // 'a' + 'b'
    'Sets Tines ▸ Tine grip',                                                   // a list's field
    'no surface found along that line',                                         // an engine reason
    'gusset too short — reaches {reach}mm out from the side, needs {min}mm',    // ... with numbers
    'The load partly crosses the layers.',                                      // the strength verdict
    'Search settings',                                                          // a placeholder
    'Stop building and turn fins off.',                                         // a tooltip
    'Load points toward you',                                                   // a screen reader's label
  ]) assert(keys.has(k), `not found any more: ${k}`);
});

Deno.test('i18n: no aria-label stays English', () => {
  assertEquals(untranslatedLabels().filter((l) => !NAMES.has(l.label)).map((l) => `${l.where}  ${l.label}`), [],
    'mark it data-i18n-aria in index.html, or set it with t()');
});

Deno.test('i18n: a label a script sets without t() is caught', () => {
  const caught = (src) => [...bareLabels(src)].length;
  assertEquals(caught(`a.setAttribute('aria-label', 'Close');`), 1);
  assertEquals(caught(`a.ariaLabel = on ? t('Hide') : 'Show';`), 1);
  assertEquals(caught('a.innerHTML = `<button aria-label="Close">×</button>`;'), 1);
  assertEquals(caught('a.innerHTML = `<b aria-label="${on ? \'Hide\' : \'Show\'}">`;'), 1);
  assertEquals(caught(`a.innerHTML = "<b aria-label='Close'>";`), 1);
  assertEquals(caught('a.innerHTML = `<b aria-label="${t(\'Close\')}">`;'), 0);
  assertEquals(caught(`a.ariaLabel = mode === 'on' ? t('Hide') : t('Show');`), 0);
  assertEquals(caught(`a.setAttribute('aria-label', t('Close')); a.title = a.ariaLabel = t('Plate {n}', { n }); a.ariaLabel = b.title;`), 0);
  assertEquals(caught('a.innerHTML = `<button aria-label="${esc(name)}">×</button>`;'), 0);
});

for (const lang of LANGS) {
  Deno.test(`i18n: every string on the page is translated (${lang})`, async () => {
    const dict = await load(lang);
    const missing = strings.filter((s) => !NAMES.has(s.key) && !translated(dict, s));
    assertEquals(missing.map((s) => `${s.where}  ${s.key}`), [], `web/i18n/${lang}.js is missing ${missing.length}`);
  });

  Deno.test(`i18n: translations keep their placeholders (${lang})`, async () => {
    const { default: dict } = await import(`../web/i18n/${lang}.js`);
    const names = (s) => [...new Set(s.match(/{\w+}/g) ?? [])].filter((p) => p !== '{n}').sort().join();
    const bad = [];
    for (const [key, val] of Object.entries(dict)) {
      for (const v of typeof val === 'string' ? [val] : Object.values(val)) if (names(v) !== names(key)) bad.push(`${key} => ${v}`);
    }
    assertEquals(bad, []);
  });
}
