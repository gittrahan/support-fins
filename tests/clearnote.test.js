// The panel's line for a pose with no overhang (web/clearnote.js): "No supports needed"
// only when the engine adds nothing. Checked against real builds, so the note can't
// contradict the fins and grams shown under it.
import { assert, assertEquals } from 'jsr:@std/assert';
import { blockTopo, loadModel, rotX } from './_util.js';
import { analyze } from '../web/overhangs.js';
import { buildFins, FIN } from '../web/fins.js';
import { clearNote, littleToStandOn, noFinsNeeded, nothingRefused } from '../web/clearnote.js';

const ALL_CLEAR = 'No supports needed this way up.';
const build = (topo, deg, opts = {}) => {
  const rot = rotX(deg), res = analyze(topo, 45, rot);
  assertEquals(res.regions.length, 0, 'the pose has overhangs: not what this tests');
  const built = buildFins(topo, res, rot, { mode: 'auto', bedPad: true, ...opts });
  const note = clearNote({ bedArea: res.bedArea, dropped: res.rawRegionCount, fins: built.fins.length });
  return { res, built, note };
};
const cube = () => blockTopo(0, 40, 0, 40, 0, 40);
const bar = () => blockTopo(0, 16, 0, 16, 0, 90);

// the whole plate, in the part's own axes for a part turned 90 about X
const KEEP = { corners: [[-200, 0, -200], [200, 0, -200], [200, 0, 200], [-200, 0, 200]], up: [0, 1, 0] };

Deno.test('clear note: a cube on its face needs nothing, and says so', () => {
  const { res, built, note } = build(cube(), 0);
  assertEquals([built.fins.length, built.pad], [0, null]);
  assertEquals(note, { good: true, keys: [ALL_CLEAR] });
  assert(noFinsNeeded(res, built), 'the Fins row would say "none possible"');
});

Deno.test('clear note: a cube on its edge gets fins and a pad, so not "no supports needed"', () => {
  const { res, built, note } = build(cube(), 45);
  assert(built.fins.length && built.pad, 'nothing built: not what this tests');
  assert(!note.good && !note.keys.includes(ALL_CLEAR), note.keys.join(' '));
  assert(!noFinsNeeded(res, built));
});

Deno.test('clear note: a bar on its edge is too narrow for fins: that is not "none needed", pad or no pad', () => {
  for (const bedPad of [true, false]) {
    const { res, built, note } = build(bar(), 45, { bedPad });
    assertEquals([built.fins.length, !!built.pad], [0, bedPad]);
    assert(!note.good);
    assert(!noFinsNeeded(res, built), `bed pad ${bedPad}`);
    // the Bed pad row tells "off" from "not needed" by this
    assert(built.seating.bedArea < FIN.padMinArea);
  }
});

Deno.test('clear note: a hex prism flat on its side gets fins, not called an all-clear; a Keep out area that blocks them is not "none needed"', () => {
  const free = build(loadModel('hexprism'), 90);
  assert(free.built.fins.length && !free.built.pad, 'no fins on it: not what this tests');
  assertEquals(free.note, { good: false, keys: ['No overhangs this way up.', 'The fins here just steady the part.'] });
  const kept = build(loadModel('hexprism'), 90, { keepOut: [KEEP] });
  assertEquals(kept.built.fins.length, 0, 'the area blocks nothing: not what this tests');
  assert(!noFinsNeeded(kept.res, kept.built));
  // nothing in the build tells it from an area that blocks nothing, so the verdict stays
  // neutral with any area on (ui/readout.js, onlySlivers)
  assert(nothingRefused(kept.res, kept.built));
  const src = Deno.readTextFileSync(new URL('../web/ui/readout.js', import.meta.url));
  assert(/const onlySlivers = refusedNone[^;]*!built\.keepOut/.test(src));
});

Deno.test('nothing refused: a flat cube beside a Keep out area is no failure; one on its edge, or a real overhang, is', () => {
  const beside = { corners: [[60, 60, 0], [80, 60, 0], [80, 80, 0], [60, 80, 0]], up: [0, 0, 1] };
  const flat = build(cube(), 0, { keepOut: [beside] });
  assert(flat.built.keepOut && !noFinsNeeded(flat.res, flat.built), 'no area on the build: not what this tests');
  assert(nothingRefused(flat.res, flat.built));
  const edge = build(bar(), 45);
  assert(!nothingRefused(edge.res, edge.built));
  assert(!nothingRefused({ ...flat.res, regions: [{}] }, flat.built));
  assert(!nothingRefused(flat.res, { ...flat.built, floating: [{ drop: 1 }] }));
  assert(!nothingRefused(flat.res, { ...flat.built, keepOut: { bare: 5 } }));
});

Deno.test('little to stand on: a cone on its tip that the pad holds is not a failed build; with the pad off its own message says so', () => {
  const held = build(loadModel('cone'), 180);
  assertEquals([held.built.fins.length, !!held.built.pad, held.built.seating.kind], [0, true, 'point'], 'not what this tests');
  assert(littleToStandOn(held.res, held.built), 'the card would stay red with a reason that is not the problem');
  const off = build(loadModel('cone'), 180, { bedPad: false });
  assert(!littleToStandOn(off.res, off.built));
  // on an edge: pad or no pad, as before
  for (const bedPad of [true, false]) { const b = build(bar(), 45, { bedPad }); assert(littleToStandOn(b.res, b.built)); }
  const flat = build(cube(), 0);
  assert(!littleToStandOn(flat.res, flat.built));
  assert(!littleToStandOn({ ...held.res, regions: [{}] }, held.built), 'a real overhang with no fin is a failure');
  const src = Deno.readTextFileSync(new URL('../web/ui/readout.js', import.meta.url));
  assert(src.includes('!drawnOk && littleToStandOn(lastResult, built)'));
});

Deno.test('clear note: small overhangs are named', () => {
  assertEquals(clearNote({ bedArea: 1000, dropped: 1, fins: 2 }).keys, ['Only small overhangs this way up.']);
  assertEquals(clearNote({ bedArea: 0, dropped: 1 }).keys[0], 'Only small overhangs this way up.');
});

Deno.test('clear note: the panel uses it, and a language switch with the fins off counts none', async () => {
  const src = await Deno.readTextFile(new URL('../web/ui/readout.js', import.meta.url));
  assert(src.includes('noFinsNeeded(lastResult, built)'));
  assert(src.includes("nothingToHold || onlySlivers ? t('none needed')"));
  assert(/syncFlatNote\(\(built && finsVisible/.test(src));
});

Deno.test('clear note i18n: every sentence is in every locale', async () => {
  const keys = new Set(['none needed']);
  for (const bedArea of [0, 1000]) for (const dropped of [0, 1]) for (const fins of [0, 1]) {
    for (const k of clearNote({ bedArea, dropped, fins }).keys) keys.add(k);
  }
  const src = await Deno.readTextFile(new URL('../web/ui/readout.js', import.meta.url));
  assert(src.includes("t('none needed')"));
  assert(src.includes("built.seating?.bedArea < FIN.padMinArea ? t('off') : t('not needed')"), 'a switched-off pad reads "not needed"');
  for (const lang of ['de', 'nl', 'pt', 'zh', 'ar']) {
    const { default: dict } = await import(`../web/i18n/${lang}.js`);
    for (const k of keys) assert(dict[k] && dict[k] !== k, `${lang} is missing: ${k}`);
  }
});
