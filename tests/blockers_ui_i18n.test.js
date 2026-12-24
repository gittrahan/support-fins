// Fin selection, slicer picker, collapsible cards and imported blockers: every string
// is in the source and translated in every locale.
import { assert } from 'jsr:@std/assert';

const KEYS = {
  "web/index.html": [
    "Support options",
    "Fin selected",
    "Remove fin",
    "Slicer",
    "Other",
    "Collapse part stats",
    "Collapse options",
    "Your slicer. Sets 3MF compatibility automatically."
],
  "web/ui/io.js": [
    "imported {n} painted support blockers as Leave bare, for this way up",
    "{n} painted support blockers not applied, so those overhangs are supported as usual (Leave bare only takes a whole overhang)",
    "painted support blockers not applied: cutting the negative parts changed the mesh",
    "{n} painted support blockers not applied: only {most} can be carried over, so those overhangs are supported as usual"
],
};

Deno.test('Sprint C strings: in the source, and translated in every locale', async () => {
  for (const [file, keys] of Object.entries(KEYS)) {
    const src = await Deno.readTextFile(new URL(`../${file}`, import.meta.url));
    for (const key of keys) {
      assert(src.includes(key), `${file} no longer says: ${key}`);
      for (const lang of ['de', 'nl', 'pt', 'zh', 'ar']) {
        const dict = (await import(`../web/i18n/${lang}.js`)).default;
        // (German and Dutch say "Slicer" too)
        const same = key === 'Slicer' && (lang === 'de' || lang === 'nl');
        assert(dict[key] && (same || dict[key] !== key), `${lang}: missing ${key}`);
      }
    }
  }
});
