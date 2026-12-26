// Every string Draw's Paint shape shows is translated in every locale, its {placeholders}
// kept, and each key is checked against the source so a reworded string can't leave a
// stale key behind.
import { assert } from 'jsr:@std/assert';
const KEYS = {
  'web/index.html': [
    'Paint',
    'Brush size',
    "Brush over the overhangs you want held, as in Orca or Bambu Studio's support paint: walls are laid under the painted surface, stopping short of anything in the way",
  ],
  'web/ui/walls.js': [
    'Brush over the overhangs you want held. Walls are laid under what you paint and stop short of anything in the way. Right-drag erases walls. Press off the part to orbit; Ctrl-Z takes a stroke back.',
    'walls already stand there — nothing new to add',
    'nothing there needs holding — paint the downward-facing surfaces (red)',
    'couldn’t place a wall under that paint: {reason}',
    'every stretch runs into the part or is too short',
    'a wall there would touch one that already stands',
    'painted: {n} wall placed; {skipped} stretches too tight or in the way were skipped',
    'painted: {n} walls placed; {skipped} stretches too tight or in the way were skipped',
  ],
  'web/ui/readout.js': ['Brush over an overhang to lay walls under what you paint'],
};
const placeholders = (s) => [...s.matchAll(/{\w+}/g)].map((m) => m[0]).sort().join();
// a source string may be split over lines with ' + ': compare with that glue taken out
const glued = (src) => src.replace(/'\s*\+\s*'/g, '');

Deno.test('paint strings: in the source, and translated in every locale with their placeholders', async () => {
  const dicts = {};
  for (const lang of ['de', 'nl', 'pt', 'zh', 'ar']) dicts[lang] = (await import(`../web/i18n/${lang}.js`)).default;
  for (const [file, keys] of Object.entries(KEYS)) {
    const src = glued(await Deno.readTextFile(new URL(`../${file}`, import.meta.url)));
    for (const key of keys) {
      assert(src.includes(key), `${file} no longer says: ${key}`);
      for (const [lang, dict] of Object.entries(dicts)) {
        const v = dict[key];
        assert(v && v !== key, `${lang}: missing ${key}`);
        for (const form of typeof v === 'string' ? [v] : Object.values(v)) {
          assert(placeholders(form) === placeholders(key), `${lang}: ${key} -> ${form} changed its placeholders`);
        }
      }
    }
  }
});
