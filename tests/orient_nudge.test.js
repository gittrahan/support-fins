// When another way up is worth a tip (web/orient-nudge.js), and that the tip is translated.
import { WEB, assert } from './_util.js';
import { orientNudge } from '../web/orient-nudge.js';

const now = { overArea: 400, grams: 10, bestWalls: 3, bare: 0, bestBare: 0 };
const face = (o) => ({ seating: 'face', regions: 1, overArea: 100, ...o });

Deno.test('orient tip: no supports at all, or far fewer', () => {
  const free = orientNudge({ ...now, best: face({ regions: 0, overArea: 0 }), bestGrams: 0 });
  assert(free?.kind === 'free' && free.pct === 100, JSON.stringify(free));
  const less = orientNudge({ ...now, best: face(), bestGrams: 3 });
  assert(less?.kind === 'less' && less.pct === 70, JSON.stringify(less));
});
Deno.test('orient tip: no overhang but a bed pad is not "no supports"', () => {
  assert(orientNudge({ ...now, best: face({ regions: 0, overArea: 0 }), bestGrams: 0.3 })?.kind === 'less');
});
Deno.test('orient tip: quiet when the win is small, unmeasured, or a worse print', () => {
  const quiet = {
    'too little saved': { best: face(), grams: 0.8, bestGrams: 0.4 },
    'most of it kept': { best: face(), bestGrams: 7 },
    'more overhang': { best: face({ overArea: 500 }), bestGrams: 1 },
    'on a point': { best: face({ seating: 'point', regions: 0, overArea: 0 }), bestGrams: 0 },
    'little overhang now': { overArea: 39, best: face({ overArea: 0, regions: 0 }), bestGrams: 0 },
    'not measured': { best: face({ regions: 0, overArea: 0 }), bestGrams: undefined },
    'measured as unknown': { best: face(), bestGrams: NaN },
    'nothing on screen': { grams: 0, best: face(), bestGrams: 0 },
    'overhang left with nothing under it': { best: face(), bestGrams: 0, bestWalls: 0 },
    'some of it left with nothing under it': { best: face(), bestGrams: 3, bestBare: 60 },
    'how much is left bare unknown': { best: face(), bestGrams: 3, bestBare: null },
    'no pose': { best: undefined, bestGrams: 0 },
  };
  for (const [why, o] of Object.entries(quiet)) assert(orientNudge({ ...now, ...o }) === null, why);
});
Deno.test('orient tip: translated in every locale', async () => {
  const html = await Deno.readTextFile(new URL('index.html', WEB));
  const js = await Deno.readTextFile(new URL('ui/orientnudge.js', WEB));
  const keys = [...js.matchAll(/\bt\('([^']+)'/g)].map((m) => m[1]);
  for (const k of ['Turn it', 'Keep mine']) { assert(html.includes(`data-i18n="${k}"`), k); keys.push(k); }
  assert(keys.length === 5, `${keys.length} strings`);
  for (const key of keys) {
    for (const lang of ['de', 'nl', 'pt', 'zh', 'ar']) {
      const { default: dict } = await import(`../web/i18n/${lang}.js`);
      assert(dict[key], `${lang}: missing ${key}`);
      for (const v of key.match(/\{\w+\}/g) ?? []) assert(dict[key].includes(v), `${lang}: ${key} lost ${v}`);
    }
  }
});
