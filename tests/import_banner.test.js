// The import error banner (web/ui/importerror.js): in an import of several files a
// later one must not wipe an earlier one's error.
import { assert, assertEquals } from 'jsr:@std/assert';
import { importBanner } from '../web/ui/importerror.js';
import { LOAD_FAILED, SUPPORTED_LANGS } from '../web/ui/i18n.js';
import { LOCKED_IDS } from '../web/ui/lock.js';

const node = () => {
  const n = { textContent: '', hidden: true, on: {}, addEventListener: (k, f) => { n.on[k] = f; } };
  return n;
};

Deno.test('import banner: errors add up until clicked away', () => {
  const n = node(), banner = importBanner(n);
  banner.show('a.stl failed');
  banner.show('b.stl failed');
  assertEquals(n.textContent, 'a.stl failed\nb.stl failed');
  assertEquals(n.hidden, false);
  n.on.click();
  assertEquals([n.textContent, n.hidden], ['', true]);
});

Deno.test('a language file that fails to load has its own message in every language', () => {
  for (const lang of Object.keys(SUPPORTED_LANGS).filter((l) => l !== 'en')) assert(LOAD_FAILED[lang], lang);
});

Deno.test('the unit nudge is locked during a live Full build: it rescales the part', () => {
  assert(LOCKED_IDS.includes('unit-nudge'));
});
