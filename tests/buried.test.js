// Undersides sunk into another solid of the part (web/buried.js, local issue 086): no
// overhang there, and the sunk piece isn't "in mid-air". Anything partly in the open, in a
// cavity, or next to an open mesh stays as it was.
import { assert, block, buildTopology, analyze, fins } from './_util.js';
import { IDENTITY3 as I } from '../web/overhangs.js';
import { floatingPieces } from '../web/pieces.js';
import { findIslands } from '../web/islands.js';

const topoOf = (...shells) => {
  const pos = new Float32Array(shells.flatMap((s) => Array.from(s)));
  return buildTopology({ getAttribute: () => ({ array: pos }) });
};
const flip = (t) => {
  const out = Float32Array.from(t);
  for (let i = 0; i < out.length; i += 9) for (let k = 0; k < 3; k++) { out[i + 3 + k] = t[i + 6 + k]; out[i + 6 + k] = t[i + 3 + k]; }
  return out;
};
const red = (topo) => Math.round(analyze(topo, 45, I).overArea);
const loose = (topo) => floatingPieces(topo, analyze(topo, 45, I), I).length;
const PLATE = block(-30, 30, -30, 30, 0, 10);

Deno.test('buried: a body sunk into a plate has no overhang and does not hang', () => {
  const t = topoOf(PLATE, block(-10, 10, -10, 10, 4, 30));
  assert(red(t) === 0, `${red(t)} mm2 red`);
  assert(loose(t) === 0, 'called loose');
});

Deno.test('buried: one standing flush on the plate too', () => {
  assert(red(topoOf(PLATE, block(-10, 10, -10, 10, 10, 30))) === 0, 'red on a flush face');
  // known limit: solids sharing whole edges weld into one shell that isn't closed, and
  // that is left as it was (red), never guessed at
  assert(red(topoOf(PLATE, block(-30, 30, -30, 30, 10, 30))) === 3600, 'shared edges');
});

Deno.test('buried: a slab on a post keeps every bit of its overhang, and is joined', () => {
  const t = topoOf(block(0, 20, 0, 30, 0, 25), block(-25, 45, 0, 30, 20, 28));
  assert(red(t) === 2100, `${red(t)} mm2 red, all 2100 of the slab's underside stays`);
  assert(loose(t) === 0, 'the slab is fused to the post');
  // nudged so nothing lines up
  const u = topoOf(block(0, 20, 0, 30, 0, 25), block(-25, 45, -7, 37, 20.3, 28));
  assert(red(u) === 70 * 44 && loose(u) === 0, `${red(u)} red`);
});

Deno.test('buried: a gap over the plate is still an overhang, and the piece still loose', () => {
  const t = topoOf(PLATE, block(-10, 10, -10, 10, 10.5, 30));
  assert(red(t) === 400 && loose(t) === 1, `${red(t)} mm2, ${loose(t)} loose`);
  assert(red(topoOf(PLATE, block(-10, 10, -10, 10, 10.1, 30))) === 400, 'a 0.1 mm print-in-place gap');
});

Deno.test('buried: a body over a hole in what it is sunk into stays red', () => {
  // four bars round a 10 mm hole: the body's corners and centre line are in them or not
  const ring = [block(-30, 30, -30, -5, 0, 10), block(-30, 30, 5, 30, 0, 10), block(-30, -5, -5, 5, 0, 10), block(5, 30, -5, 5, 0, 10)];
  assert(red(topoOf(...ring, block(-20, 20, -20, 20, 4, 30))) === 1600, 'its underside is partly in the open');
  assert(red(topoOf(...ring, block(-3, 3, -3, 3, 5, 30))) === 36, 'wholly over the hole');
});

Deno.test('buried: a cavity ceiling stays red', () => {
  const t = topoOf(block(-20, 20, -20, 20, 0, 40), flip(block(-10, 10, -10, 10, 10, 30)), block(18, 40, -5, 5, 0, 20));
  assert(red(t) === 400, `${red(t)} mm2`);
  // a body hanging into the cavity from above: its underside is in the open
  const u = topoOf(block(-20, 20, -20, 20, 0, 40), flip(block(-10, 10, -10, 10, 10, 30)), block(-4, 4, -4, 4, 20, 45));
  assert(red(u) === 464, `${red(u)} mm2`);
});

Deno.test('buried: an open mesh or an inside-out solid hides nothing', () => {
  const body = block(-10, 10, -10, 10, 4, 30);
  assert(red(topoOf(PLATE.slice(18), body)) === 400, 'open plate');
  assert(red(topoOf(flip(PLATE), body)) >= 400, 'inside-out plate');
});

Deno.test('buried: two crossed bars, one held up by the other, and a chain of them', () => {
  const post = block(-2, 2, -28, -24, 0, 18), y = block(-3, 3, -30, 30, 14, 20), x = block(-30, 30, 10, 16, 14, 20);   // y and x: same heights
  assert(loose(topoOf(post, y, x)) === 0, 'joined through each other');
  assert(loose(topoOf(post, x)) === 1, 'without the bar between them it hangs');
  assert(loose(topoOf(y, block(40, 50, 0, 10, 0, 5), x)) === 2, 'joined to each other, but neither rests');
});

Deno.test('buried: Auto holds the arm above, and the cache stays on the page', () => {
  const t = topoOf(PLATE, block(-10, 10, -10, 10, 4, 30), block(-10, 25, -6, 6, 24, 30));
  const r = analyze(t, 45, I), b = fins.buildFins(t, r, I, { mode: 'auto', bedPad: true });
  assert(b.fins.length > 0, 'the arm gets its fins');
  assert(!b.floating?.length, 'nothing floats');
  assert(!('_buried' in { ...t }), 'the cache stays off a copy for the Worker');
});

const starts = (topo) => findIslands(topo, analyze(topo, 44, I), I).length;      // 44: a 45 degree face isn't red
/** A square tip: apex down at z0, `w` wide at z1. */
const tip = (x, y, z0, z1, w) => {
  const a = [x, y, z0], c = [[-w, -w], [w, -w], [w, w], [-w, w]].map(([i, j]) => [x + i / 2, y + j / 2, z1]);
  return [0, 1, 2, 3].flatMap((i) => [...a, ...c[(i + 1) % 4], ...c[i]]).concat([...c[0], ...c[1], ...c[2], ...c[0], ...c[2], ...c[3]]);
};

Deno.test('buried: a sunk body is no mid-air start either, flat or pointed', () => {
  assert(starts(topoOf(PLATE, block(-10, 10, -10, 10, 4, 30))) === 0, 'flat');
  assert(starts(topoOf(PLATE, tip(1.3, 0.7, 5, 12, 10))) === 0, 'pointed');
  assert(starts(topoOf(PLATE, tip(1.3, 0.7, 12, 19, 10))) === 1, 'a tip 2 mm over the plate still starts in the air');
});

Deno.test('buried: a level edge sunk at both ends but open between them still starts in the air', () => {
  // a bar on edge (turned 45 degrees about x), across two posts, or over a full plate
  const c = Math.SQRT1_2;
  const turned = (b) => { const t = block(...b), o = Float32Array.from(t); for (let i = 0; i < t.length; i += 3) { o[i + 1] = c * t[i + 1] - c * t[i + 2]; o[i + 2] = c * t[i + 1] + c * t[i + 2]; } return o; };
  const bar = turned([-25.3, 25.7, 6, 12, 6, 12]);          // its low edge at z = 8.49
  const posts = [block(-30, -20, -30, 30, 0, 10), block(20, 30, -30, 30, 0, 10)];
  assert(starts(topoOf(PLATE, bar)) === 0, 'along a full plate');
  assert(starts(topoOf(...posts, bar)) === 1, 'between two posts');
});

Deno.test('buried: two loose boxes standing on each other are still loose', () => {
  assert(loose(topoOf(PLATE, block(40, 50, 0, 10, 10, 16), block(41, 49, 1, 9, 16, 22))) === 1, 'flush');
  assert(loose(topoOf(PLATE, block(40, 50, 0, 10, 10, 16), block(41, 49, 1, 9, 15, 22))) === 2, 'sunk: both named');
  // the lower one of a stack that stands on the plate is joined on
  assert(loose(topoOf(PLATE, block(0, 10, 0, 10, 9, 16), block(5, 40, 1, 9, 12, 22))) === 0, 'on the plate');
});

Deno.test('buried: a stray open face beside the part hides no cavity ceiling', () => {
  const part = [block(-20, 20, -20, 20, 0, 40), flip(block(-10, 10, -10, 10, 10, 30)), block(18, 40, -5, 5, 0, 20)];
  assert(red(topoOf(...part, [50, -30, 5, 50, 30, 5, 50, 0, 80])) >= 400, 'the ceiling went');
});

Deno.test('buried: a slot under a big face keeps it red', () => {
  // 300 mm of cover with a 2 mm slot, off centre and off the diagonal
  for (const [a, b] of [[40.3, 42.3], [-101.7, -99.7]]) {
    const t = topoOf(block(-160, a, -160, 160, 0, 10), block(b, 160, -160, 160, 0, 10), block(-150, 150, -150, 150, 5, 30));
    assert(red(t) === 90000, `${red(t)} mm2`);
  }
});

Deno.test('buried: a cavity with a hole in its own mesh hides nothing inside it', () => {
  const hollow = [block(-20, 20, -20, 20, 0, 40), flip(block(-10, 10, -10, 10, 10, 30))];
  const under = (t) => { const r = analyze(t, 45, I); let a = 0; for (let f = 0; f < t.nFaces; f++) if (r.over[f] && t.pos[f * 9 + 2] === 20) a += t.area[f]; return Math.round(a); };
  const peg = block(18, 40, -5, 5, 0, 20);
  for (let miss = 0; miss < 12; miss++) {
    const v = Array.from(hollow[1]); v.splice(miss * 9, 9);
    // at three places, one of them level with the hole
    for (const y of [-6, 0, 5]) for (const top of [24, 45]) {
      assert(under(topoOf(hollow[0], v, block(-3, 1, y - 2, y + 2, 20, top), peg)) === 16, `void without triangle ${miss}, y ${y}`);
    }
  }
});

Deno.test('buried: a face too big to read is not taken for a join', () => {
  // a 700 mm ramp, and a box clear above its slope but inside its bounds
  const L = 700, H = 60, a = [0, 0, 0], b = [L, 0, 0], c = [L, 0, H], d = [0, L, 0], e = [L, L, 0], g = [L, L, H];
  const ramp = [a, b, c, d, g, e, a, d, e, a, e, b, b, e, g, b, g, c, a, c, g, a, g, d].flat();
  const t = topoOf(ramp, block(300, 320, 300, 320, 40, 55));
  assert(red(t) === 400 && loose(t) === 1, `${red(t)} red, ${loose(t)} loose`);
});
