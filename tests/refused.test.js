// The reasons with numbers in them (web/refused.js): the English stays what it was, and
// the page can say each one in every language, its numbers filled in.
import { assert, assertEquals } from 'jsr:@std/assert';
import { analyze, block, blockTopo, buildTopology, fins } from './_util.js';
import { drawnWall } from '../web/draw.js';
import { swayAtFace } from '../web/sway.js';
import { setLanguage, whyText } from '../web/ui/i18n.js';

const ID = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const OPTS = { tines: true, layerHeight: 0.2 };
const sideAt = (topo, z) => {
  for (let f = 0; f < topo.nFaces; f++) if (topo.nrm[f * 3 + 1] < -0.9 && topo.pos[f * 9 + 2] >= z) return f;
};
/** A brace clicked at height z on the first -y side starting at `low` or higher. */
const brace = (topo, low, z, more) => swayAtFace(topo, analyze(topo, 45, ID), ID, sideAt(topo, low), [0, -15, z], { ...OPTS, ...more });

/** A block on a narrow pedestal: its sides start 70 mm up. */
function raised() {
  const pos = new Float32Array([...block(-8, 8, -8, 8, 0, 70), ...block(-20, 20, -15, 15, 70, 150)]);
  return buildTopology({ getAttribute: (k) => (k === 'position' ? { array: pos } : null) });
}

const short = blockTopo(-20, 20, -15, 15, 0, 20);
const built = fins.buildFins(short, analyze(short, 45, ID), ID, { mode: 'auto', bedPad: true, layerHeight: 0.2, sway: { on: true } });

const CASES = [
  [drawnWall([0, 0, 20], [1.5, 0, 20], new Float32Array(0)),
    'wall too short — 1.5mm, needs 2mm', 'Wand zu kurz — 1.5 mm, braucht 2 mm'],
  [drawnWall([-4, 0, 20], [4, 0, 20], new Float32Array(0), 0, { through: [0, 4, 20] }),
    'curve too tight — 4.0mm radius, needs 5mm', 'Kurve zu eng — Radius 4.0 mm, braucht 5 mm'],
  [brace(blockTopo(-20, 20, -15, 15, 0, 8), 0, 4),
    'that face only reaches 8mm up — too short to need a brace', 'diese Fläche reicht nur 8 mm hoch — zu niedrig, um eine Stützrippe zu brauchen'],
  // what Auto and the worker hand the page, not just sway.js
  [built.sway, 'the part is only 20mm tall, too short to sway', 'das Bauteil ist nur 20 mm hoch, zu niedrig zum Schwanken'],
  [brace(raised(), 69, 110, { allowStilt: false }), /^this side only starts 7\dmm up, so the brace would stand \d+mm holding nothing before it grips \(max \d+mm\) — rotate so this side reaches the plate$/,
    /^diese Seite beginnt erst in 7\d mm Höhe, die Stützrippe stünde also \d+ mm frei, bevor sie greift \(höchstens \d+ mm\) — /],
];

for (const [r, en, de] of CASES) {
  Deno.test(`refused: ${r.why}`, async () => {
    const same = (got, want) => (want instanceof RegExp ? assert(want.test(got), got) : assertEquals(got, want));
    same(r.reason, en);
    await setLanguage('en');
    assertEquals(whyText(r), r.reason, 'the page says the same English');
    await setLanguage('de');
    same(whyText(r), de);
    for (const lang of ['nl', 'pt', 'zh', 'ar']) {
      await setLanguage(lang);
      const said = whyText(r);
      assert(said !== r.reason && !/[{}]/.test(said), `${lang}: ${said}`);
      for (const v of Object.values(r.params)) assert(said.includes(String(v)), `${lang} lost ${v}: ${said}`);
    }
    await setLanguage('en');
  });
}
