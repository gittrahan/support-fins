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
    "Easiest (1-click): in OrcaSlicer 2.5 open the Orca Cloud plugin hub, search \"Support Fins\" and subscribe so Orca updates it for you. Manual fallback: Plugins ▸ Install plugin, pick support_fins_orca.py and tick it. Then Process settings ▸ Advanced ▸ Others ▸ Slicing Pipeline Plugin ▸ Add plugin ▸ Support Fins. Slice; answer Yes to any first-slice permission prompt.",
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
