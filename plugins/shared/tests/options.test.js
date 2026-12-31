// options.json -- the settings every plugin dialog is built from -- must say what the
// website says (same defaults, ranges and choices as web/index.html) and must drive
// the engine (every option is one computeFins takes, and changing it changes the fins:
// no dialog control the math ignores).
//
//   deno test --allow-read plugins/shared/tests/
import { computeFins, ENGINE_DEFAULTS, optionsFromDialog, optionVisible, schemaFor } from '../engine/fins_entry.js';
import { DEFAULT_THRESHOLD } from '../../../web/overhangs.js';
import { readSTL, MODELS, rotX, rotY, assert, block } from '../../../tests/_util.js';
import { CUTOUT_PATTERNS } from '../../../web/cutout.js';
import { SWAY } from '../../../web/sway.js';
import { FIN } from '../../../web/fins/config.js';
import { GAP_LAYERS, GAP_MOST, gapMm, wholeGap } from '../../../web/gap.js';

const SCHEMA = JSON.parse(Deno.readTextFileSync(new URL('../engine/options.json', import.meta.url)));
const HTML = Deno.readTextFileSync(new URL('../../../web/index.html', import.meta.url));
const SETTINGS_JS = Deno.readTextFileSync(new URL('../../../web/ui/settings.js', import.meta.url));
const OPTS = SCHEMA.options;
const byKey = Object.fromEntries(OPTS.map((o) => [o.key, o]));
const close = (a, b) => Math.abs(a - b) < 1e-9;

// The site's control for an id: its tag attributes, and for a <select> its options.
function siteControl(id) {
  const m = HTML.match(new RegExp(`<(input|select)\\b[^>]*(?<![\\w-])id="${id}"[^>]*>`));
  assert(m, `no control #${id} in web/index.html`);
  const attr = (name) => m[0].match(new RegExp(`(?<![\\w-])${name}="([^"]*)"`))?.[1];
  const ctl = { tag: m[1], type: attr('type'), checked: /\bchecked\b/.test(m[0]),
                value: attr('value'), min: attr('min'), max: attr('max'), step: attr('step') };
  if (ctl.tag === 'select') {
    const body = HTML.slice(m.index, HTML.indexOf('</select>', m.index));
    ctl.options = [...body.matchAll(/<option value="([^"]*)"([^>]*)>([^<]*)<\/option>/g)]
      .map(([, value, rest, label]) => ({ value, label: label.trim(), selected: /\bselected\b/.test(rest) }));
  }
  return ctl;
}
// With `percent`, the site shows the entry's value x 100.
const fromSite = (o, v) => (o.percent ? Number(v) / 100 : Number(v));
// Options the site shows that a plugin dialog deliberately leaves out (options.json $comment).
const SITE_ONLY_CHOICES = { padStyle: ['custom'], mode: ['draw'] };
// A site checkbox the site ticks itself from another control; a dialog stores what it
// holds, so the schema offers Auto (the site's own rule) beside On and Off.
// A site menu a dialog offers as a plain number: Support gap is a count of layers on the
// site, mm in a host (saved configs and --gap are in mm), moved to whole layers by seat.js.
const SITE_LAYERS = { gap: 'auto' };
const SITE_AUTO_CHECKBOX = { separateWalls: 'ticked by the site when Vertical (resin) tines is picked' };
// Every site control that is NOT in options.json, and why. A new control on the site
// fails the test below until it is added to the schema or listed here.
const SITE_EXCLUDED = {
  'first-layer': "the site's guess at the slicer's first layer; a slicer host passes its own layers as levels (Orca does)",
  'section-layer': 'site print-layer slider in Section view (display only)',
  'material-format': 'browser 3MF compatibility; host adapters own their export format',
  'slicer': 'site slicer preference that sets 3MF compatibility; plugins run inside their own host slicer',
  'iface-gap': 'the gap under the interface material, which the plugins have no field for (iface)',
  'separate-tines': 'browser-only material-part export; plugin adapters keep their existing single support mesh',
  'full-brace-depth': 'browser opt-in; plugin dialogs retain the established 60 mm Sway depth limit',
  'cal-angle': 'Calibrate menu: a test print result, written into the setting it is for',
  'cal-gap': 'Calibrate menu: a test print result, written into the setting it is for',
  'cal-grip': 'Calibrate menu: a test print result, written into the setting it is for',
  'cal-pad': 'Calibrate menu: a test print result, written into the setting it is for',
  'cal-cutout': 'Calibrate menu: a test print result, written into the setting it is for',
  'sway-cross-height': 'browser sway cross-ribs only; plugin dialogs retain the default rib height ratio',
  'tall-ribs': 'the plugins build with the engine default (on, as the site starts); a dialog control can follow',
  'paint-size': 'browser-only brush radius for Draw > Paint; hosts place walls by their own tools',
  'wavy-fins': 'off by default: it printed solid, but the tall-wall ribs did a little better, so it is a site option for now',
  'tall-ribs-mm': 'browser tall-wall rib threshold; plugin dialogs retain the default 100 mm height',
  'file': 'loading a model is the host\'s job', 'file-add': 'adding a model to the plate is the host\'s job', 'volume': 'site build-volume preview',
  'vx': 'site build-volume preview', 'vy': 'site build-volume preview', 'vz': 'site build-volume preview',
  'plugins-computer': 'picks which plugin download to offer',
  'pose-x': 'the part\'s pose is the host\'s', 'pose-y': 'the part\'s pose is the host\'s', 'pose-z': 'the part\'s pose is the host\'s',
  'scale-x-mm': 'the part\'s size is the host\'s (every CAD and slicer scales it)',
  'scale-x-pct': 'the part\'s size is the host\'s (every CAD and slicer scales it)',
  'scale-y-mm': 'the part\'s size is the host\'s (every CAD and slicer scales it)',
  'scale-y-pct': 'the part\'s size is the host\'s (every CAD and slicer scales it)',
  'scale-z-mm': 'the part\'s size is the host\'s (every CAD and slicer scales it)',
  'scale-z-pct': 'the part\'s size is the host\'s (every CAD and slicer scales it)',
  'scale-uniform': 'the part\'s size is the host\'s (every CAD and slicer scales it)',
  'show-removal': 'site display',
  'show-layers': 'site display', 'highlight-small': 'site display', 'show-islands': 'site display', 'show-rings': 'site display',
  'nav-preset': 'site mouse navigation', 'opts-search': 'site settings search',
  'pad-h': 'Custom pad', 'pad-gap': 'Custom pad', 'pad-grip': 'Custom pad', 'pad-margin': 'Custom pad',
  'iface': 'a third 3MF object for a second material; the plugins hand the host one body',
  'wall-lines': 'the plugins scale by nozzle diameter but retain 2-line walls (web/nozzle.js)',
  'curved-walls': 'site first, off by default: the plugins build without it until the print test (web/prop/curved.js)',
  'rounded-feet': 'browser FDM opt-in; plugin defaults keep their feet',
  'anchor': 'Anchor fins are placed by hand with a click on the part, which the plugins have no viewport for (web/ui/walls.js)',
  'auto-gussets': 'experimental browser opt-in; plugin dialogs follow once print-tested',
};

Deno.test('options.json is well formed', () => {
  const sections = new Set(SCHEMA.sections.map((s) => s.id));
  assert(OPTS.length >= 10, `only ${OPTS.length} options`);
  assert(new Set(OPTS.map((o) => o.key)).size === OPTS.length, 'duplicate key');
  const checkCond = (key, c) => {
    if (typeof c === 'string') assert(byKey[c]?.type === 'bool', `${key}: showIf ${c} is not a bool option`);
    else if (c.any) c.any.forEach((x) => checkCond(key, x));
    else {
      assert(byKey[c.key]?.type === 'choice', `${key}: showIf ${c.key} is not a choice option`);
      for (const v of c.in) assert(byKey[c.key].choices.some((ch) => ch.value === v), `${key}: showIf ${c.key} has no ${v}`);
    }
  };
  for (const o of OPTS) {
    assert(sections.has(o.section), `${o.key}: unknown section ${o.section}`);
    assert(['bool', 'number', 'choice'].includes(o.type), `${o.key}: unknown type ${o.type}`);
    assert(o.label && o.tooltip, `${o.key}: needs a label and a tooltip`);
    if (o.showIf) { assert(Array.isArray(o.showIf), `${o.key}: showIf must be a list`); o.showIf.forEach((c) => checkCond(o.key, c)); }
    if (o.hostSupplied) assert(o.hostSupplied === 'slicer', `${o.key}: unknown hostSupplied ${o.hostSupplied}`);
    if (o.type === 'number') assert(o.min <= o.default && o.default <= o.max, `${o.key}: default out of range`);
    if (o.type === 'choice') assert(o.choices.some((c) => c.value === o.default), `${o.key}: default not a choice`);
  }
});

Deno.test('every default, range and choice is the website\'s', () => {
  for (const o of OPTS) {
    if (o.key === 'widenBedFeet') {
      assert(!o.site && o.type === 'bool' && o.default === false, 'fin feet is an opt-in plugin checkbox');
      assert(o.hosts?.join() === 'orca', 'only Orca offers fin feet');
      const offeredBy = (host) => schemaFor(host).options.some((option) => option.key === o.key);
      assert(offeredBy('orca') && !offeredBy('cli'),
        'fin feet must appear in the Orca dialog only');
      continue;
    }
    const site = siteControl(o.site);
    if (o.key in SITE_LAYERS) {
      assert(site.options.map((c) => c.value).join() === ['auto', ...GAP_LAYERS].join(), `${o.key}: #${o.site} is not Auto and the layer counts`);
      assert(site.options.find((c) => c.selected).value === SITE_LAYERS[o.key], `${o.key}: #${o.site} does not start at Auto`);
      assert(o.max === GAP_MOST, `${o.key}: a host can't reach every count the site offers`);
      for (const h of [0.08, 0.12, 0.2, 0.28, 0.6]) assert(close(gapMm('auto', h), wholeGap(o.default, h)), `${o.key}: default at ${h} layers is not the site's Auto`);
    } else if (o.key in SITE_AUTO_CHECKBOX) {
      assert(site.type === 'checkbox' && !site.checked, `${o.key}: #${o.site} is not an unticked checkbox`);
      assert(o.choices.map((c) => c.value).join() === 'auto,on,off' && o.default === 'auto', `${o.key}: not Auto / On / Off`);
      // ...and the site still ticks it from the tine direction, which Auto copies
      assert(/el\('separate-walls'\)\.checked = el\('tine-dir'\)\.value === 'vertical'/.test(SETTINGS_JS),
        `${o.key}: web/ui/settings.js no longer ticks #${o.site} for Vertical tines; Auto copies that rule`);
    } else if (o.type === 'bool') {
      assert(site.type === 'checkbox', `${o.key}: #${o.site} is not a checkbox`);
      assert(site.checked === o.default, `${o.key}: default ${o.default}, site ${site.checked}`);
    } else if (o.type === 'number') {
      assert(close(fromSite(o, site.value), o.default), `${o.key}: default ${o.default}, site ${site.value}`);
      for (const k of ['min', 'max', 'step']) {
        assert(close(fromSite(o, site[k]), o[k]), `${o.key}: ${k} ${o[k]}, site ${site[k]}`);
      }
    } else {
      const siteChoices = site.options.filter((c) => !(SITE_ONLY_CHOICES[o.key] || []).includes(c.value));
      const want = siteChoices.map((c) => `${c.value}=${c.label}`).join(', ');
      const got = o.choices.map((c) => `${c.value}=${c.label}`).join(', ');
      assert(got === want, `${o.key}: choices [${got}], site [${want}]`);
      const siteDefault = (site.options.find((c) => c.selected) || site.options[0]).value;
      assert(o.default === siteDefault, `${o.key}: default ${o.default}, site ${siteDefault}`);
    }
  }
});

Deno.test('every site control is in the schema or left out on purpose', () => {
  const ids = [...HTML.matchAll(/<(?:input|select)\b[^>]*(?<![\w-])id="([^"]*)"/g)].map((m) => m[1]);
  assert(ids.length > 20, `found only ${ids.length} site controls`);
  const inSchema = new Set(OPTS.map((o) => o.site));
  for (const id of ids) assert(inSchema.has(id) || id in SITE_EXCLUDED, `#${id} is on the site but neither in options.json nor SITE_EXCLUDED`);
  for (const id of Object.keys(SITE_EXCLUDED)) assert(ids.includes(id), `SITE_EXCLUDED lists #${id}, which the site no longer has`);
});

Deno.test('the choices are exactly what the engine knows', () => {
  const values = (k) => byKey[k].choices.map((c) => c.value);
  assert(values('cutout').join() === CUTOUT_PATTERNS.join(), 'cutout choices vs web/cutout.js');
  // and the entry takes every choice offered (pad styles are the entry's own list)
  const cube = Float64Array.from(readSTL(Deno.readFileSync(`${MODELS}cube.stl`)));
  for (const o of OPTS.filter((x) => x.type === 'choice')) {
    for (const c of o.choices) computeFins(cube, optionsFromDialog({ [o.key]: c.value }));
  }
  computeFins(cube, {});
});

Deno.test('the entry\'s defaults are the schema\'s; sway\'s are sway.js\'s', () => {
  for (const o of OPTS) {
    if (o.key.startsWith('sway.')) continue;
    // a host-only option (options.json hosts): the host that shows it sends it, and the
    // entry leaves it off for every other one (Bridge counterbores' steps are the host's to cut)
    if (o.hosts) { assert(ENGINE_DEFAULTS[o.key] === false, `${o.key}: a host-only option must be off in the entry`); continue; }
    assert(ENGINE_DEFAULTS[o.key] === o.default, `${o.key}: entry ${ENGINE_DEFAULTS[o.key]}, schema ${o.default}`);
  }
  // Sway is passed whole by a host (sway: {on, ...}), so its defaults are sway.js's own.
  assert(ENGINE_DEFAULTS.sway === null && byKey['sway.on'].default === false, 'sway must default off');
  assert(byKey['sway.tineSpacing'].default === SWAY.tineSpacing, 'sway.tineSpacing vs SWAY');
  assert(byKey['sway.reach'].default === SWAY.reach, 'sway.reach vs SWAY');
  assert(byKey['sway.gripFrom'].default === 0, 'sway.gripFrom: sway.js defaults it to 0');
  assert(byKey.threshold.default === DEFAULT_THRESHOLD, 'threshold vs web/overhangs.js DEFAULT_THRESHOLD');
});

Deno.test('optionVisible hides exactly what the site hides (web/ui/settings.js)', () => {
  const shown = (key, values) => optionVisible(key, values);
  for (const tines of [true, false]) {
    assert(shown('sideClearance', { tineDir: 'vertical', tines }), 'side clearance remains active in resin');
    for (const key of ['bottomGap', 'bottomAnchors']) {
      assert(shown(key, { tineDir: 'horizontal', tines }), `${key}: hidden for FDM`);
      assert(!shown(key, { tineDir: 'vertical', tines }), `${key}: shown for resin`);
    }
  }
  assert(shown('tineDensity', {}) && !shown('tineDensity', { tines: false }), 'tine grip follows Tines');
  // layer height: always, since the Support gap is whole layers of it
  assert(shown('layerHeight', { tines: false, padStyle: 'off' }), 'layer height with no pad, no tines');
  for (const k of ['sway.gripFrom', 'sway.tineSpacing', 'sway.reach']) assert(!shown(k, {}), `${k} while sway is off`);
  assert(shown('sway.reach', { 'sway.on': true, tines: false }), 'brace depth needs only sway');
  for (const k of ['sway.gripFrom', 'sway.tineSpacing']) {
    assert(shown(k, { 'sway.on': true }) && !shown(k, { 'sway.on': true, tines: false }), `${k} follows sway AND tines`);
  }
  for (const k of ['mode', 'gap', 'threshold', 'padStyle', 'cutout', 'tines', 'sway.on']) assert(shown(k, {}), `${k} always shown`);
  // the coverage slider is Auto's; Long walls is Full coverage's (settings.js syncCoverageUI)
  assert(shown('coverage', {}) && !shown('coverage', { mode: 'full' }), 'coverage follows Auto');
  assert(!shown('longWalls', {}) && shown('longWalls', { mode: 'full' }), 'Long walls follows Full coverage');
  for (const tineDir of ['horizontal', 'vertical']) for (const tines of [true, false]) {
    const values = { tineDir, tines, separateWalls: 'on' };
    assert(!shown('separateWalls', values) && shown('separateWalls', { ...values, mode: 'full' }),
      'Separate walls follows Full coverage, not tines or direction');
    assert(optionsFromDialog(values).separateWalls === 'on', 'hidden value lost when changing modes');
  }
});

Deno.test('Separate walls defaults to Auto and takes only its choices', () => {
  assert(byKey.separateWalls.default === 'auto' && ENGINE_DEFAULTS.separateWalls === 'auto', 'not Auto');
  for (const v of ['auto', 'on', 'off']) assert(optionsFromDialog({ separateWalls: v }).separateWalls === v, v);
  for (const separateWalls of [true, false, 'true', 1, 'yes', [], {}]) {
    let error;
    try { optionsFromDialog({ separateWalls }); } catch (e) { error = e; }
    assert(error?.message.includes('separateWalls must be one of auto, on, off'), `accepted ${JSON.stringify(separateWalls)}`);
  }
});

Deno.test('optionsFromDialog: nests, checks, drops sway when off', () => {
  const o = optionsFromDialog({ gap: '0.3', 'sway.on': 'True', 'sway.reach': 0.2, coverage: '0.25', tines: 'false' });
  assert(o.gap === 0.3 && o.coverage === 0.25 && o.tines === false, JSON.stringify(o));
  assert(o.sway.on === true && o.sway.reach === 0.2, `sway not nested: ${JSON.stringify(o.sway)}`);
  assert(!('sway' in optionsFromDialog({ 'sway.on': false, 'sway.reach': 0.2 })), 'sway sent while off');
  assert(!('sway' in optionsFromDialog({ 'sway.on': 'false', 'sway.reach': 0.2 })), '"false" turned sway on');
  // null / '' = the default: the key is simply not sent
  const unset = optionsFromDialog({ layerHeight: '', tines: null, 'sway.on': true, 'sway.tineSpacing': null });
  assert(!('layerHeight' in unset) && !('tines' in unset) && !('tineSpacing' in unset.sway), JSON.stringify(unset));
  // a slicer's own layer height is used as is, even outside the dialog's range
  assert(optionsFromDialog({ layerHeight: 0.06 }).layerHeight === 0.06, 'host layer height clamped');
  for (const bad of [{ 'sway-on': true }, { toString: 1 }, { padStyle: 'custom' }, { coverage: 'lots' },
                     { coverage: 50 }, { tineDensity: 20 }, { 'sway.reach': 15 }, { threshold: true },
                     { tines: 1 }, { tines: 'no' }, { layerHeight: 0 }, { layerHeight: [] }]) {
    let threw = false;
    try { optionsFromDialog(bad); } catch { threw = true; }
    assert(threw, `accepted ${JSON.stringify(bad)}`);
  }
});

Deno.test('dialog defaults build exactly the engine defaults', () => {
  const defaults = Object.fromEntries(OPTS.map((x) => [x.key, x.default]));
  const same = (a, b) => a.length > 0 && a.length === b.length && a.every((v, i) => v === b[i]);
  const lbracket = posed(), bar = Float64Array.from(readSTL(Deno.readFileSync(`${MODELS}bar.stl`)));
  assert(same(computeFins(lbracket, optionsFromDialog(defaults)).triangles, computeFins(lbracket, {}).triangles),
         'lbracket: dialog defaults differ from engine defaults');
  const swayOn = { ...defaults, 'sway.on': true };
  assert(same(computeFins(bar, optionsFromDialog(swayOn)).triangles, computeFins(bar, { sway: { on: true } }).triangles),
         'bar: dialog sway defaults differ from sway.js defaults');
});

// A model tilted about Y. The lbracket at 35 deg gets walls, tines and a pad, so every
// option shows -- but Plate only needs a wall standing on the part, which it has none
// of: the portal on its side at Y90 stands its one wall on its lower leg. Long walls
// needs rows that change the fill: the cylinder at Y35.
function posed(name = 'lbracket', deg = 35, rot = rotY) {
  const pos = readSTL(Deno.readFileSync(`${MODELS}${name}.stl`)), m = rot(deg);
  const out = new Float64Array(pos.length);
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i], y = pos[i + 1], z = pos[i + 2];
    out[i] = m[0] * x + m[3] * y + m[6] * z;
    out[i + 1] = m[1] * x + m[4] * y + m[7] * z;
    out[i + 2] = m[2] * x + m[5] * y + m[8] * z;
  }
  return out;
}

// Each option, set to each other value it offers, until one moves the fins.
function changesFins(part, o, base, build) {
  const tries = o.type === 'bool' ? [!o.default]
    : o.type === 'choice' ? o.choices.map((c) => c.value).filter((v) => v !== o.default)
    : [o.min, o.max].filter((v) => v !== o.default);
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  return tries.some((v) => !same(base, build(v).triangles));
}

Deno.test('every option reaches the geometry (no dead dialog control)', () => {
  const lbracket = posed();
  const pocket = new Float32Array([...block(-20, 20, -5, 5, 0, 5), ...block(-20, 20, -5, 5, 15, 17),
    ...block(-20, 20, -5, -1.1, 5, 15), ...block(-20, 20, 1.1, 5, 5, 15)]);
  const bar = Float64Array.from(readSTL(Deno.readFileSync(`${MODELS}bar.stl`)));  // upright: braced
  try {
    const plain = computeFins(lbracket, {}).triangles;
    const portal = posed('portal', 90), rowed = posed('cylinder', 35), sphere = posed('sphere', 0);
    const mixed = posed('portal', 60, rotX);  // the same wall reaches the part and the plate
    const braced = computeFins(bar, { sway: { on: true } }).triangles;
    const bored = Float64Array.from(readSTL(Deno.readFileSync(new URL('../../../tests/fixtures/counterbore_down.stl', import.meta.url))));
    for (const o of OPTS) {
      const [, sub] = o.key.split('.');
      const ok = o.key === 'sway.on'
        ? changesFins(bar, o, computeFins(bar, {}).triangles, (v) => computeFins(bar, { sway: { on: v } }))
        : sub
          ? changesFins(bar, o, braced, (v) => computeFins(bar, { sway: { on: true, [sub]: v } }))
          : o.key === 'pinDepth'   // shown only for vertical tines (resin pins, #309)
            ? changesFins(lbracket, o, computeFins(lbracket, { tineDir: 'vertical' }).triangles,
                (v) => computeFins(lbracket, { tineDir: 'vertical', pinDepth: v }))
          : o.key === 'longWalls'   // shown only in Full coverage
            ? changesFins(rowed, o, computeFins(rowed, { mode: 'full' }).triangles,
                (v) => computeFins(rowed, { mode: 'full', longWalls: v }))
          : o.key === 'separateWalls'   // the sphere has joined fill walls and bases
            ? changesFins(sphere, o, computeFins(sphere, { mode: 'full' }).triangles,
                (v) => computeFins(sphere, { mode: 'full', separateWalls: v }))
          : o.key === 'mode'   // Full adds only where Auto's fins leave red: the cylinder at Y35
            ? changesFins(rowed, o, computeFins(rowed, {}).triangles, (v) => computeFins(rowed, { mode: v }))
          : ['sideClearance', 'bottomGap', 'bottomAnchors'].includes(o.key)
            ? changesFins(pocket, o, computeFins(pocket, {}).triangles, (v) => computeFins(pocket, { [o.key]: v }))
          : o.key === 'bridgeCounterbores'   // a downward counterbore's ring: Full fins it (Auto leaves it bare)
            ? changesFins(bored, o, computeFins(bored, { mode: 'full', bridgeCounterbores: true }).triangles,
                (v) => computeFins(bored, { mode: 'full', bridgeCounterbores: v }))
          : o.key === 'widenBedFeet'
            ? changesFins(mixed, o, computeFins(mixed, {}).triangles,
                (v) => computeFins(mixed, optionsFromDialog({ widenBedFeet: v }, 'orca')))
          : o.key === 'plateOnly'
            ? changesFins(portal, o, computeFins(portal, {}).triangles, (v) => computeFins(portal, { plateOnly: v }))
          : changesFins(lbracket, o, plain, (v) => computeFins(lbracket, { [o.key]: v }));
      assert(ok, `${o.key}: no value it offers changes the fins`);
    }
  } finally { computeFins(bar, {}); }   // put the engine back on its defaults
});

// Full coverage builds at the default coverage, as the site does: the slider is hidden
// there, so a value a host still sends must not move the fins (no input the math ignores
// in one mode and reads in the other).
Deno.test('Full coverage ignores the coverage slider and Auto ignores Long walls, as the site does', () => {
  assert(byKey.coverage.default === FIN.coverDefault, 'coverage default vs FIN.coverDefault (the site\'s Full)');
  const lbracket = posed();
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  const full = computeFins(lbracket, { mode: 'full' }).triangles;
  assert(same(full, computeFins(lbracket, { mode: 'full', coverage: 0 }).triangles), 'Full read coverage 0');
  assert(same(full, computeFins(lbracket, { mode: 'full', coverage: 1 }).triangles), 'Full read coverage 1');
  // (on a part Auto's fins leave red: on the lbracket there is none, and Full is Auto)
  const rowed = posed('cylinder', 35), auto = computeFins(rowed, {}).triangles;
  assert(!same(computeFins(rowed, { mode: 'full' }).triangles, auto), 'Full built the same fins as Auto');
  // and Long walls is Full's alone: hidden in Auto, so it must not move Auto's fins
  assert(same(auto, computeFins(rowed, { longWalls: false }).triangles), 'Auto read Long walls');
});
