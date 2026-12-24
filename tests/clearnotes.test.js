// The notes that say a clearance setting has nothing to act on (web/clearnotes.js,
// GitHub #526) must be true: no support stands on the part, or no pad was built and
// the pad numbers build exactly the same supports.
import { analyze, assert, block, blockTopo, buildTopology, fins, loadModel, WEB } from './_util.js';
const { idleClearances } = await import(`${WEB}clearnotes.js`);
const { buildFins } = fins;

const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const RX90 = [1, 0, 0, 0, 0, 1, 0, -1, 0];
const BASE = { padStyle: 'custom', padCustom: { h: 0.2, gap: 0.12, grip: 0, margin: 4 }, propGap: 0.2,
  sideClearance: 0.35, bottomGap: 0.2, bottomAnchors: false, tineDir: 'horizontal' };
const soup = (b) => JSON.stringify([b.triangles, b.padTriangles]);
const merged = (...parts) => {
  const pos = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let i = 0; for (const p of parts) { pos.set(p, i); i += p.length; }
  return buildTopology({ getAttribute: (k) => (k === 'position' ? { array: pos } : null) });
};
// a T on the plate (walls stand on the plate) and a C (walls stand on its lower arm)
const tee = () => merged(block(-5, 5, -10, 10, 0, 20), block(-25, 25, -10, 10, 20, 25));
const cee = () => merged(block(-25, 25, -10, 10, 0, 5), block(-25, -15, -10, 10, 5, 25), block(-25, 25, -10, 10, 25, 30));

const build = (topo, rot, mode, t = {}) => buildFins(topo, analyze(topo, 45, rot), rot,
  { mode, bedPad: true, tines: true, tunables: { ...BASE, ...t } });

Deno.test('a clearance note shows only when it is true', () => {
  const seen = { bottom: 0, pad: 0 };
  try {
    for (const [name, topo] of [['tee', tee()], ['cee', cee()], ...['portal', 'tshape', 'staircase', 'lbracket', 'torus'].map((n) => [n, loadModel(n)])]) {
      for (const rot of [I, RX90]) for (const mode of ['auto', 'full']) {
        const b = build(topo, rot, mode), was = soup(b);
        const idle = idleClearances({ built: b, padStyle: 'custom' });
        const same = (t) => soup(build(topo, rot, mode, t)) === was;
        if (idle.bottom) {
          seen.bottom++;
          // lowest point of each wall: on the plate, not held a gap off the part
          for (const f of b.fins) {
            const z = Math.min(...f.triRanges.flatMap(([lo, hi]) => b.triangles.slice(lo, hi).map((v) => v[2])));
            assert(z < 0.05, `${name} ${mode}: a support starts at z ${z}, but the note says none stands on the part`);
          }
        }
        if (idle.pad) {
          seen.pad++;
          assert(same({ padCustom: { h: 0.6, gap: 0, grip: 0.1, margin: 8 } }), `${name} ${mode}: the pad fields did something`);
        }
      }
    }
  } finally { fins.applyTunables({ padStyle: 'auto', bottomGap: 0.2, bottomAnchors: false }); }
  assert(seen.bottom > 0 && seen.pad > 0, `no build showed each note: ${JSON.stringify(seen)}`);
});

Deno.test('the Bottom gap note hides once a support stands on the part', () => {
  const b = build(cee(), I, 'auto');
  fins.applyTunables({ padStyle: 'auto' });
  assert(b.props.some((p) => p.partAttached), 'the C should have a wall on its lower arm');
  assert(!idleClearances({ built: b }).bottom, 'the note showed with a wall on the part');
  const none = { props: [], pad: null };
  assert(!idleClearances({ built: none }).bottom, 'no supports at all: nothing to explain');
  assert(idleClearances({ built: none, drawn: [{ info: { ok: true } }] }).bottom, 'a drawn wall on the plate');
  assert(!idleClearances({ built: none, drawn: [{ kind: 'gusset', info: {} }] }).bottom, 'a gusset');
  assert(!idleClearances({ built: b, walls: false }).bottom, 'Draw with nothing drawn');
  assert(!idleClearances({ built: null, padStyle: 'custom' }).pad, 'no build yet');
});

Deno.test('the clearance notes are on the page and translated in every locale', async () => {
  const html = Deno.readTextFileSync(new URL('../web/index.html', import.meta.url));
  for (const id of ['bottom-idle-note', 'pad-idle-note']) {
    const key = html.match(new RegExp(`id="${id}" hidden data-i18n="([^"]+)"`))?.[1];
    assert(key, `${id} is missing`);
    for (const lang of ['nl', 'de', 'pt', 'zh', 'ar']) {
      const { default: dict } = await import(`${WEB}i18n/${lang}.js`);
      assert(dict[key] && dict[key] !== key, `${lang}: missing ${key}`);
    }
  }
});
