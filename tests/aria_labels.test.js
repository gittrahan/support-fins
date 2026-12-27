// data-i18n-aria (web/ui/i18n.js): the label a screen reader says follows the language.
import { assertEquals } from 'jsr:@std/assert';

const attrs = { 'aria-label': 'Next layer' };
const node = { dataset: {}, getAttribute: (k) => attrs[k] ?? null, setAttribute: (k, v) => { attrs[k] = v; } };
globalThis.document = {
  documentElement: {},
  querySelectorAll: (sel) => (sel === '[data-i18n-aria]' ? [node] : []),
};
const { setLanguage } = await import('../web/ui/i18n.js');

Deno.test('aria-label: translated from the English in the markup, in every switch, and back', async () => {
  for (const [lang, label] of [['de', 'Nächste Schicht'], ['nl', 'Volgende laag'], ['en', 'Next layer'], ['zh', '下一层'], ['en', 'Next layer']]) {
    await setLanguage(lang);
    assertEquals(attrs['aria-label'], label, lang);
  }
});
