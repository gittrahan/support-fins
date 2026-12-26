// The panel's line for a pose with no overhang (web/clearnote.js): "No supports needed"
// only when the engine adds nothing. Checked against real builds, so the note can't
// contradict the fins and grams shown under it.
import { assert, assertEquals } from 'jsr:@std/assert';
import { blockTopo, rotX } from './_util.js';
import { analyze } from '../web/overhangs.js';
import { buildFins, FIN } from '../web/fins.js';
import { clearNote, noFinsNeeded } from '../web/clearnote.js';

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

Deno.test('clear note: a bar leaning on its edge gets only the pad; with the pad off, fins are not "not needed"', () => {
  const on = build(bar(), 45);
  assert(!on.built.fins.length && on.built.pad, 'not a pad-only build: not what this tests');
  assert(!on.note.good);
  assert(noFinsNeeded(on.res, on.built));
  const off = build(bar(), 45, { bedPad: false });
  assert(!noFinsNeeded(off.res, off.built), 'nothing holds it, and the row says that is fine');
  // the Bed pad row tells "off" from "not needed" by this
  assert(off.built.seating.bedArea < FIN.padMinArea && !off.built.pad);
});

Deno.test('clear note: fins on a part that stands are called optional; small overhangs are named', () => {
  assertEquals(clearNote({ bedArea: 1000, fins: 2 }).keys, ['No overhangs this way up.', 'The fins here are optional.']);
  assertEquals(clearNote({ bedArea: 1000, dropped: 1, fins: 2 }).keys, ['Only small overhangs this way up.']);
  assertEquals(clearNote({ bedArea: 0, dropped: 1 }).keys[0], 'Only small overhangs this way up.');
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
