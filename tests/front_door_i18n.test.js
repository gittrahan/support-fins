// Front door, export and fix-chip strings: every string it shows is in the source and
// translated in every locale.
import { assert } from 'jsr:@std/assert';

// as ui/i18n.js matches keys: curly and straight quotes are one
const norm = (s) => s.replace(/[“”]/g, '"').replace(/[‘’]|\\'/g, "'");
const KEYS = {
  "web/index.html": [
    "Recommended",
    "Separate supports — cleanest snap-off in Bambu / Orca / Prusa",
    "Part and supports merged into one solid",
    "Rotate a part however it prints best, and Support Fins bakes the breakaway supports right into the 3MF or STL. It prints the same on any machine, in any slicer, with supports turned off.",
    "Try a sample model",
    "Breakaway fin",
    "first layer",
    "Assign filaments",
  ],
  "web/ui/export.js": [
    "Turn slicer supports OFF",
    "Turn auto-brim off too.",
    "Match profile:",
    "Keep objects together",
    "Don't use Auto-Arrange. \"No config, geometry only\" and, in Bambu Studio, \"G-code path conflict\" messages are expected.",
    "Give each named support part (bodies, tines, interfaces) its filament in the slicer's object list.",
    "Exported {name} — Next in your slicer",
    "Exported all plates — Next in your slicer",
  ],
  "web/ui/io.js": [
    "Loading…",
    "Could not load sample model:",
  ],
  "web/ui/islands.js": [
    "red cones",
    "cones hidden",
    "Hide red cones",
    "Show red cones",
    "Try Full coverage",
  ],
  "web/ui/orientchip.js": [
    "Find better orientation",
  ],
  "web/ui/suggestnote.js": [
    "This way up the bores point up, so there's no support to pull out of a hole ({grams} g of fins, all on the outside).",
  ],
  "web/ui/readout.js": [
    "({pct}% of part)",
    "(<1% of part)",
    "Turn on Bed pad",
    "Allow supports on part",
  ],
};

Deno.test('Front door, export and fix-chip strings: in the source, and translated in every locale', async () => {
  for (const [file, keys] of Object.entries(KEYS)) {
    const src = norm(await Deno.readTextFile(new URL(`../${file}`, import.meta.url)));
    for (const key of keys) {
      assert(src.includes(key), `${file} no longer says: ${key}`);
      for (const lang of ['de', 'nl', 'pt', 'zh', 'ar']) {
        const dict = (await import(`../web/i18n/${lang}.js`)).default;
        assert(dict[key] && dict[key] !== key, `${lang}: missing ${key}`);
      }
    }
  }
});
