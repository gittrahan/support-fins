// Import check and plugin menu strings: every string it shows is in the source and
// translated in every locale.
import { assert } from 'jsr:@std/assert';

// as ui/i18n.js matches keys: curly and straight quotes are one
const norm = (s) => s.replace(/[“”]/g, '"').replace(/[‘’]|\\'/g, "'");
const KEYS = {
  "web/ui/io.js": [
    "The mesh has {n} open edges (a gap or hole) — check the slicer preview.",
    "Part is very small ({mm} mm across) — exported in inches or metres?",
    "Inches → mm (×25.4)",
    "Metres → mm (×1000)",
    "Keep as mm",
    "Could not read {name}: {msg}",
  ],
  "web/ui/volume.js": [
    "Custom…",
  ],
  "web/ui/plugins.js": [
    "2.5 nightly or newer · Orca Cloud or manual .py · experimental",
    "1. In OrcaSlicer 2.5, subscribe to Support Fins on Orca Cloud, then tick it in Plugins. 2. In Plugins, run \"Turn on Support Fins\": it adds the plugin to the current process preset (ticking alone isn't enough). 3. Turn off Enable support, then slice. Installing by hand instead: Plugins ▸ Install plugin, pick support_fins_orca.py, then tick it and do steps 2 and 3.",
    "0.50 or newer · export plugin · experimental",
    "Preferences ▸ Plugins ▸ Install plugin…, pick the zip and allow the requested memory/fuel limits. File ▸ Export ▸ Support Fins 3MF (or STL), or Model tab ▸ Support Fins.",
    "Rhino 8 (macOS + Windows) · experimental · build locally with Rhino 8",
    "Beta 0.1 (tested on Apple-silicon Mac; Windows untested). Compiling the .yak requires a local Rhino 8 install, so there is no prebuilt download yet.",
    "Build guide",
    "Run python3 plugins/rhino/build.py (needs Rhino 8), drag the .yak onto Rhino or install it with yak, and restart. Commands: SupportFins, SupportFinsDraw, SupportFinsSettings.",
    "node support-fins.mjs part.stl (or deno run -RW support-fins.mjs part.stl) → part-fins.3mf, part + fins. Pass --preserve-project on a Bambu Studio or MakerWorld project .3mf to keep its plates, layout and settings while adding fins. --help lists every setting.",
  ],
};

Deno.test('Import check and plugin menu strings: in the source, and translated in every locale', async () => {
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
