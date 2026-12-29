import { t } from './i18n.js';
import { keepOnScreen } from './menuplace.js';
// Plugins menu: the topbar's download list for every slicer / CAD plugin.
//
// The files are the rolling `plugins-latest` GitHub release, rebuilt by
// .github/workflows/plugins.yml on every push to main that touches web/ or
// plugins/, so a link here always gets the engine this site runs. Download links
// are plain <a href>s (GitHub's download URLs send no CORS headers, but a
// navigation doesn't need them). The version line under each plugin is the asset's
// label ("Fusion add-in 0.7.754 · engine 28ed79c", written by
// plugins/shared/release_labels.py), read through the GitHub API, which IS
// CORS-open; fetched once, the first time the menu opens, and left out if it fails.
//
// Cura, Blender and FreeCAD carry a V8 library, so they ship one file per
// computer; one "Your computer" picker (guessed from the browser) chooses for all.
import { el } from './dom.js';

const REPO = 'gittrahan/support-fins';
const TAG = 'plugins-latest';
const DOWNLOAD = `https://github.com/${REPO}/releases/download/${TAG}/`;
const API = `https://api.github.com/repos/${REPO}/releases/tags/${TAG}`;

// Your-computer choices. Each per-platform plugin maps these to its own file name.
const COMPUTERS = [
  ['mac-arm64', 'macOS (Apple silicon)'],
  ['mac-x64', 'macOS (Intel)'],
  ['windows-x64', 'Windows'],
  ['linux-x64', 'Linux (x86-64)'],
  ['linux-arm64', 'Linux (ARM64)'],
];

// Blender names its platforms macos-*; it ships no Linux ARM build.
const BLENDER = { 'mac-arm64': 'macos-arm64', 'mac-x64': 'macos-x64', 'windows-x64': 'windows-x64', 'linux-x64': 'linux-x64' };

// file: a name, or (computer) => name / null when there's no build for it.
const PLUGINS = [
  {
    name: 'OrcaSlicer', needs: '2.5 nightly or newer · Orca Cloud or manual .py · experimental',
    link: 'https://cloud.orcaslicer.com/app/plugins/shared-plugins/42520a1e-e6fd-47d6-956f-e18c2e108522',
    linkText: 'Orca Cloud',
    file: 'support_fins_orca.py',
    install: '1. In OrcaSlicer 2.5, subscribe to Support Fins on Orca Cloud, then tick it in Plugins. 2. In Plugins, run "Turn on Support Fins": it adds the plugin to the current process preset (ticking alone isn\'t enough). 3. Turn off Enable support, then slice. Installing by hand instead: Plugins ▸ Install plugin, pick support_fins_orca.py, then tick it and do steps 2 and 3.',
  },
  {
    name: 'PrusaSlicer', needs: '3.0 alpha · for tilted parts · you place each fin by hand',
    // a warning line under the row: what a user must know before downloading
    note: 'Adds one angled fin that you set under a tilted part. PrusaSlicer\'s plugins can\'t read the part\'s mesh, so it isn\'t shaped to the part like the other plugins. New in 0.2.0.',
    file: 'support-fins-prusa.zip',
    install: 'Unzip, copy com.printfins.support-fins into the lua folder beside PrusaSlicer.ini, restart. Menu Support Fins ▸ Add a Fin: set Slope Angle to the underside\'s angle, then move the fin so its slope sits 0.2 mm under the part. Size it with Fin Height, not the scale tool: scaling stretches the one-layer tines.',
  },
  {
    name: 'Cura', needs: '5.x · experimental',
    file: (c) => `SupportFins-${c}.curapackage`,
    install: 'Drag the .curapackage onto Cura and restart. Select a part, Extensions ▸ Support Fins ▸ Add Support Fins.',
  },
  {
    name: 'Fusion', needs: 'Windows + macOS · experimental',
    file: 'SupportFins.zip',
    install: 'Unzip. Utilities ▸ Add-Ins ▸ Scripts and Add-Ins ▸ + ▸ pick the folder, Run (tick Run on Startup). Solid ▸ Create ▸ Insert Support Fins.',
  },
  {
    name: 'Blender', needs: '4.2 or newer · experimental',
    file: (c) => (BLENDER[c] ? `support_fins-${BLENDER[c]}.zip` : null),
    install: 'Edit ▸ Preferences ▸ Get Extensions ▸ ⌄ ▸ Install from Disk, pick the zip. Sidebar (N) ▸ Support Fins ▸ Add.',
  },
  {
    name: 'FreeCAD', needs: '1.0 · experimental · parametric: recomputes when the part changes',
    file: (c) => `support-fins-freecad-${c}.zip`,
    install: 'Unzip into the Mod folder of FreeCAD\'s user data folder (Help ▸ About shows it) and restart. Toolbar ▸ Add Support Fins.',
  },
  {
    name: 'SolidWorks', needs: 'Windows · experimental',
    note: 'Built and tested against the engine, but not yet run in SolidWorks itself: tell us how it goes.',
    file: 'support-fins-solidworks.zip',
    install: 'Unzip somewhere it can stay, right-click SupportFins\\install.bat ▸ Run as administrator, restart SolidWorks. In a part: Support Fins tab ▸ Support Fins.',
  },
  {
    name: 'SolidCraft', needs: '0.50 or newer · export plugin · experimental',
    file: 'support-fins-solidcraft.zip',
    install: 'Preferences ▸ Plugins ▸ Install plugin…, pick the zip and allow the requested memory/fuel limits. File ▸ Export ▸ Support Fins 3MF (or STL), or Model tab ▸ Support Fins.',
  },
  {
    name: 'Rhino', needs: 'Rhino 8 (macOS + Windows) · experimental · build locally with Rhino 8',
    note: 'Beta 0.1 (tested on Apple-silicon Mac; Windows untested). Compiling the .yak requires a local Rhino 8 install, so there is no prebuilt download yet.',
    link: `https://github.com/${REPO}/tree/main/plugins/rhino`,
    linkText: 'Build guide',
    install: 'Run python3 plugins/rhino/build.py (needs Rhino 8), drag the .yak onto Rhino or install it with yak, and restart. Commands: SupportFins, SupportFinsDraw, SupportFinsSettings.',
  },
  {
    name: 'Onshape', needs: 'custom feature (its own port of the engine)',
    link: 'https://cad.onshape.com/documents/607917e8e297a68eb42cfb58',
    linkText: 'Open in Onshape',
    guide: `https://raw.githubusercontent.com/${REPO}/main/plugins/onshape/SupportFins_User_Guide.pdf`,
    install: 'Any Part Studio ▸ Custom features ▸ Add custom features ▸ Fin Supports document ▸ Support-Fins FS, then select the part.',
  },
  {
    name: 'Command line', needs: 'Deno or Node 20.10+ · fins a whole folder · stands in for a plugin in slicers with none: Bambu Studio, QIDI Studio, Creality Print, Snapmaker Orca, Flashforge',
    file: 'support-fins.mjs',
    install: 'node support-fins.mjs part.stl (or deno run -RW support-fins.mjs part.stl) → part-fins.3mf, part + fins. Pass --preserve-project on a Bambu Studio or MakerWorld project .3mf to keep its plates, layout and settings while adding fins. --help lists every setting.',
  },
  {
    name: 'MCP server', needs: 'Node 20.10+ or Deno 2 · for AI apps: Claude Code, Claude Desktop · experimental',
    note: 'Lets an AI app fin parts on your computer. Should also work with design tools that have an MCP server but no plugins, like LayerLing (self-hosted copies; layerling.com has MCP off): the AI app fins the part you export and brings the fins back in. Not yet tried end to end, and small parts only; otherwise open the 3MF in your slicer.',
    file: 'support-fins-mcp.mjs',
    install: 'Claude Code: claude mcp add support-fins -- node /full/path/to/support-fins-mcp.mjs (Deno: deno run -RWE in place of node). Other apps: add an MCP server that runs that same command. Then ask, e.g. "fin bracket.stl tilted 35° on Y".',
  },
];

// Best guess at the visitor's computer. Safari can't tell an Intel Mac from an
// Apple-silicon one, so a Mac defaults to Apple silicon (what Macs have shipped
// since 2020); the picker fixes a wrong guess.
async function guessComputer() {
  const ua = navigator.userAgent;
  let arch = '';
  try {
    arch = (await navigator.userAgentData?.getHighEntropyValues(['architecture']))?.architecture || '';
  } catch { /* not offered: guess from the platform alone */ }
  if (/Mac/.test(ua)) return arch === 'x86' ? 'mac-x64' : 'mac-arm64';
  if (/Windows/.test(ua)) return 'windows-x64';
  if (/Linux|X11/.test(ua)) return arch === 'arm' || /aarch64|arm64/i.test(ua) ? 'linux-arm64' : 'linux-x64';
  return 'windows-x64';
}

const btn = el('plugins');
const panel = el('plugins-menu');
const computer = el('plugins-computer');
const list = el('plugins-list');
let labels = null;      // asset name -> label, once fetched

// "Cura plugin 0.7.753 · mac-arm64 · engine 28ed79c" -> { version: "v0.7.753", engine:
// "engine 28ed79c" }: the row already names the plugin and the picker the platform.
// A label without a version (an older build's) shows none.
function splitLabel(label) {
  const [first, ...rest] = label.split(' · ');
  const v = first.match(/(\d[\w.-]*)$/);
  return { version: v ? `v${v[1]}` : '', engine: rest.find((p) => p.startsWith('engine')) || '' };
}

// One collapsible row per plugin: the summary is the name, its version once the
// labels load, and its Download button (one click to the file); opening it shows what it needs, any warning,
// the version line and the install steps. All start closed so the list scans.
function render() {
  const c = computer.value;
  const wasOpen = new Set([...list.querySelectorAll('details[open]')].map((d) => d.dataset.name));
  list.replaceChildren(...PLUGINS.map((p) => {
    const row = document.createElement('details');
    row.className = 'plugin';
    row.dataset.name = p.name;
    row.open = wasOpen.has(p.name);           // a computer change keeps what's open
    const head = document.createElement('summary');
    head.className = 'plugin-head';
    const file = typeof p.file === 'function' ? p.file(c) : p.file;
    const label = file && labels?.[file] ? splitLabel(labels[file]) : null;
    const title = document.createElement('span');
    title.className = 'plugin-name';
    const name = document.createElement('b');
    name.textContent = t(p.name);
    title.append(name);
    if (label?.version) {
      const v = document.createElement('span');
      v.className = 'plugin-v';
      v.textContent = ` · ${label.version}`;
      title.append(v);
    }
    head.append(title);
    if (p.link) {
      const link = document.createElement('a');
      link.className = 'btn sm';
      link.href = p.link;
      link.target = '_blank';
      link.rel = 'noopener';
      link.textContent = t(p.linkText);
      head.append(link);
    }
    if (file) {
      const go = document.createElement('a');
      go.className = 'btn sm';
      go.href = DOWNLOAD + file;
      go.textContent = t('Download');
      go.title = file;
      head.append(go);
    } else if (file === null) {
      const none = document.createElement('span');
      none.className = 'plugin-none';
      none.textContent = t('No build');
      head.append(none);
    }
    if (p.guide) {
      const guide = document.createElement('a');
      guide.className = 'btn sm';
      guide.href = p.guide;
      guide.target = '_blank';
      guide.rel = 'noopener';
      guide.textContent = t('Guide (PDF)');   // raw.githubusercontent serves it as a file, so it downloads
      head.append(guide);
    }
    const body = document.createElement('div');
    body.className = 'plugin-body';
    const needs = document.createElement('div');
    needs.className = 'plugin-needs';
    needs.textContent = file === null ? t('No build for {name}', { name: t(COMPUTERS.find(([k]) => k === c)[1]) }) : t(p.needs);
    body.append(needs);
    if (p.note) {
      const note = document.createElement('div');
      note.className = 'plugin-note';
      note.textContent = t(p.note);
      body.append(note);
    }
    if (label?.engine) {
      const ver = document.createElement('div');
      ver.className = 'plugin-ver';
      ver.textContent = label.engine.replace(/^engine\b/, t('engine'));
      body.append(ver);
    }
    if (file !== null) {
      const how = document.createElement('div');
      how.className = 'plugin-how';
      how.dir = 'auto';   // Arabic steps read right to left, English left to right
      how.textContent = t(p.install);
      body.append(how);
    }
    row.append(head, body);
    return row;
  }));
}

async function fetchLabels() {
  if (labels) return;
  labels = {};
  try {
    const res = await fetch(API, { headers: { Accept: 'application/vnd.github+json' } });
    if (!res.ok) return;
    for (const a of (await res.json()).assets || []) if (a.label) labels[a.name] = a.label;
    render();
  } catch { /* offline or rate-limited: the downloads still work, just unversioned */ }
}

const place = keepOnScreen(panel);

function setOpen(open) {
  panel.hidden = !open;
  btn.setAttribute('aria-expanded', String(open));
  if (open) {
    // the menus close each other on pointerdown only; a keyboard open must too
    for (const [b, m] of [['export', 'export-menu'], ['calibrate', 'calibrate-menu']]) {
      el(m).hidden = true;
      el(b).setAttribute('aria-expanded', 'false');
    }
    fetchLabels();
    place();
    computer.focus();
  }
}

for (const [key, text] of COMPUTERS) computer.add(new Option(t(text), key));
computer.addEventListener('change', render);
let picked = false;
computer.addEventListener('change', () => { picked = true; }, { once: true });
guessComputer().then((c) => { if (!picked) { computer.value = c; render(); } });
render();

btn.addEventListener('click', () => setOpen(panel.hidden));
el('export').addEventListener('click', () => { if (!panel.hidden) setOpen(false); });
// click-away / Esc close it, like the Export menu
document.addEventListener('pointerdown', (e) => {
  if (!panel.hidden && !e.target.closest('.plugins-wrap')) setOpen(false);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !panel.hidden) { setOpen(false); btn.focus(); }
});
window.addEventListener('languagechange', () => {
  for (const [key, text] of COMPUTERS) computer.querySelector(`option[value="${key}"]`).textContent = t(text);
  render();
});
