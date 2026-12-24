// Which way a support comes off (web/pullway.js), for View's removal arrows.
import { assert } from './_util.js';
import { pullWay } from '../web/pullway.js';

const WALL = [[10, -8, 20], [10, 8, 20]];                 // runs along y, 10 mm out
// a post the height of everything; like a ray cast at a mesh, only its surface stops a path
const box = (x0, x1, y0, y1) => (p, d, mm) => {
  const inside = (s) => {
    const x = p[0] + d[0] * s, y = p[1] + d[1] * s;
    return x > x0 && x < x1 && y > y0 && y < y1;
  };
  for (let s = 0.05; s <= mm; s += 0.05) if (inside(s) !== inside(s - 0.05)) return true;
  return false;
};
const any = (...f) => (...a) => f.some((g) => g(...a));
const pull = (blocked) => pullWay(WALL, 0, 20, [0, 0], blocked);
const is = (w, x, y) => assert(w && Math.abs(w.dir[0] - x) < 1e-9 && Math.abs(w.dir[1] - y) < 1e-9, JSON.stringify(w));

Deno.test('pull way: sideways, away from the part', () => {
  is(pull(() => false), 1, 0);
  is(pull(box(-5, 5, -20, 20)), 1, 0);
});
Deno.test('pull way: the other side when the part stands outside the wall', () => {
  is(pull(box(14, 20, -20, 20)), -1, 0);
  is(pull(box(14, 20, 5, 9)), -1, 0);     // beside one end only: the wall still can't move that way
});
Deno.test('pull way: a thick part close against the wall is in the way', () => {
  is(pull(box(10.65, 60, -20, 20)), -1, 0);      // nearer than the arrow starts, deeper than it reaches
});
Deno.test('pull way: under a slope, each spot on the wall is asked below its own top', () => {
  // the wall rises 4 -> 40 along y, the part a slab right above it: a path inside it is blocked
  const slope = [[10, -20, 4], [10, 20, 40]];
  const inPart = ([, y, z]) => z > 4 + (y + 20) * 0.9;
  is(pullWay(slope, 0, 40, [0, 0], (p) => inPart(p)), 1, 0);
  const w = pullWay(slope, 0, 40, [0, 0], () => false);
  assert(!inPart(w.from), `the arrow starts in the part: ${w.from}`);
});
Deno.test('pull way: a wall in a slot slides out of its open end', () => {
  const slot = any(box(5, 9, -20, 20), box(11.5, 15, -20, 20));
  const w = pull(slot);
  assert(w && !w.side && w.dir[0] === 0, JSON.stringify(w));
  is(pull(any(slot, box(5, 15, 12, 20))), 0, -1);        // one end closed: the other
});
Deno.test('pull way: no arrow when the part is on every side', () => {
  assert(pull(() => true) === null);
  assert(pullWay([[1, 1], [1, 1]], 0, 5, [0, 0], () => false) === null, 'no length');
});

Deno.test('Show removal arrows: on the page and translated in every locale', async () => {
  const html = await Deno.readTextFile(new URL('../web/index.html', import.meta.url));
  for (const key of ['Show removal arrows', 'An arrow beside each support showing which way it comes off the part.']) {
    assert(html.includes(key), key);
    for (const lang of ['de', 'nl', 'pt', 'zh', 'ar']) {
      const { default: dict } = await import(`../web/i18n/${lang}.js`);
      assert(dict[key] && dict[key] !== key, `${lang}: missing ${key}`);
    }
  }
});
