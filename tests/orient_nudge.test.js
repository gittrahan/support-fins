// Proactive background auto-orient nudge decision logic (web/orient-nudge.js).
// Pure function with zero DOM dependencies: verifies every accept and reject
// branch of pickOrientNudge() and its threshold constants.

import { WEB, assert } from './_util.js';

const {
  ORIENT_NUDGE_MAX_FACES,
  ORIENT_NUDGE_MIN_OVER,
  pickOrientNudge,
} = await import(`${WEB}orient-nudge.js`);

Deno.test('orient-nudge: threshold constants match contract', () => {
  assert(ORIENT_NUDGE_MAX_FACES === 200_000, `expected 200_000, got ${ORIENT_NUDGE_MAX_FACES}`);
  assert(ORIENT_NUDGE_MIN_OVER === 40, `expected 40, got ${ORIENT_NUDGE_MIN_OVER}`);
});

Deno.test('pickOrientNudge: support-free jackpot returns kind "free"', () => {
  const res = pickOrientNudge({
    currentOverArea: 320,
    currentRegions: 2,
    currentGrams: 6.4,
    best: { regions: 0, overArea: 0, seating: 'face' },
    bestGrams: 0,
  });
  assert(res !== null, 'expected a support-free nudge');
  assert(res.kind === 'free', `expected kind "free", got ${res.kind}`);
  assert(res.savedPct === 100, `expected savedPct 100, got ${res.savedPct}`);
  assert(res.currentGrams === 6.4, `expected currentGrams 6.4, got ${res.currentGrams}`);
  assert(res.bestGrams === 0, `expected bestGrams 0, got ${res.bestGrams}`);

  // Works when fins are off (currentGrams null/undefined)
  const noGrams = pickOrientNudge({
    currentOverArea: 120,
    currentRegions: 1,
    currentGrams: null,
    best: { regions: 0, overArea: 0, seating: 'face' },
    bestGrams: null,
  });
  assert(noGrams !== null && noGrams.kind === 'free', 'expected free nudge without grams');
  assert(noGrams.currentGrams === null && noGrams.bestGrams === 0,
    `unexpected grams: ${JSON.stringify(noGrams)}`);
});

Deno.test('pickOrientNudge: major gram reduction returns kind "less"', () => {
  const res = pickOrientNudge({
    currentOverArea: 400,
    currentRegions: 3,
    currentGrams: 10.0,
    best: { regions: 1, overArea: 120, seating: 'face' },
    bestGrams: 3.0,
  });
  assert(res !== null, 'expected a "less" nudge');
  assert(res.kind === 'less', `expected kind "less", got ${res.kind}`);
  assert(res.savedPct === 70, `expected savedPct 70, got ${res.savedPct}`);
  assert(res.currentGrams === 10.0 && res.bestGrams === 3.0,
    `unexpected grams: ${JSON.stringify(res)}`);
});

Deno.test('pickOrientNudge: rejects tiny gram savings (< 0.5 g)', () => {
  // Huge % drop in both area (90%) and grams (50%), but only 0.4 g saved: not worth interrupting.
  const res = pickOrientNudge({
    currentOverArea: 200,
    currentRegions: 2,
    currentGrams: 0.8,
    best: { regions: 1, overArea: 20, seating: 'face' },
    bestGrams: 0.4,
  });
  assert(res === null, `expected null for < 0.5 g saving, got ${JSON.stringify(res)}`);
});

Deno.test('pickOrientNudge: rejects modest gram reduction (>= 65% of current)', () => {
  // Overhang area drops by 60%, saving >= 0.5 g, but bestGrams is 70% of currentGrams.
  const res = pickOrientNudge({
    currentOverArea: 500,
    currentRegions: 2,
    currentGrams: 10.0,
    best: { regions: 1, overArea: 200, seating: 'face' },
    bestGrams: 7.0,
  });
  assert(res === null, `expected null when bestGrams >= 65% of current, got ${JSON.stringify(res)}`);
});

Deno.test('pickOrientNudge: rejects modest overhang reduction (>= 55% of current)', () => {
  const res = pickOrientNudge({
    currentOverArea: 400,
    currentRegions: 2,
    currentGrams: 10.0,
    best: { regions: 1, overArea: 240, seating: 'face' },
    bestGrams: 2.0,
  });
  assert(res === null, `expected null when overArea >= 55% of current, got ${JSON.stringify(res)}`);
});

Deno.test('pickOrientNudge: rejects point-seated best pose', () => {
  const freeOnPoint = pickOrientNudge({
    currentOverArea: 300,
    currentRegions: 2,
    currentGrams: 8.0,
    best: { regions: 0, overArea: 0, seating: 'point' },
    bestGrams: 0,
  });
  assert(freeOnPoint === null, 'must never recommend a pose balanced on a point');

  const lessOnPoint = pickOrientNudge({
    currentOverArea: 300,
    currentRegions: 2,
    currentGrams: 8.0,
    best: { regions: 1, overArea: 50, seating: 'point' },
    bestGrams: 1.0,
  });
  assert(lessOnPoint === null, 'must never recommend a point-seated partial reduction');
});

Deno.test('pickOrientNudge: rejects small current overhang (< 40 mm²), zero regions, or missing best', () => {
  const tinyOver = pickOrientNudge({
    currentOverArea: 39.9,
    currentRegions: 1,
    currentGrams: 2.0,
    best: { regions: 0, overArea: 0, seating: 'face' },
    bestGrams: 0,
  });
  assert(tinyOver === null, 'should not nudge when currentOverArea < ORIENT_NUDGE_MIN_OVER');

  const noRegions = pickOrientNudge({
    currentOverArea: 100,
    currentRegions: 0,
    currentGrams: 2.0,
    best: { regions: 0, overArea: 0, seating: 'face' },
    bestGrams: 0,
  });
  assert(noRegions === null, 'should not nudge when currentRegions is 0');

  const noBest = pickOrientNudge({
    currentOverArea: 200,
    currentRegions: 2,
    currentGrams: 5.0,
    best: null,
    bestGrams: null,
  });
  assert(noBest === null, 'should not nudge when best is null');
});

Deno.test('pickOrientNudge: falls back to overhang-area reduction when currentGrams is null', () => {
  const res = pickOrientNudge({
    currentOverArea: 500,
    currentRegions: 3,
    currentGrams: null,
    best: { regions: 1, overArea: 150, seating: 'face' },
    bestGrams: 2.5,
  });
  assert(res !== null, 'expected overhang-only "less" nudge');
  assert(res.kind === 'less', `expected kind "less", got ${res.kind}`);
  assert(res.savedPct === 70, `expected savedPct 70, got ${res.savedPct}`);
  assert(res.currentGrams === null && res.bestGrams === null,
    `expected null grams in fallback, got ${JSON.stringify(res)}`);

  // Also falls back cleanly when bestGrams is null (e.g., cheap pass without fin builds)
  const noBestGrams = pickOrientNudge({
    currentOverArea: 400,
    currentRegions: 2,
    currentGrams: 8.0,
    best: { regions: 1, overArea: 100, seating: 'unknown' },
    bestGrams: null,
  });
  assert(noBestGrams !== null && noBestGrams.kind === 'less' && noBestGrams.savedPct === 75,
    `expected 75% area fallback, got ${JSON.stringify(noBestGrams)}`);
  assert(noBestGrams.currentGrams === null && noBestGrams.bestGrams === null,
    `expected null grams when bestGrams missing, got ${JSON.stringify(noBestGrams)}`);
});
