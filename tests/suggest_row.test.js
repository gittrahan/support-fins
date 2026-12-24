// A Suggest row shows a fin count only when the build was measured, and measuring
// stops on a row click or at its time budget (web/ui/suggestrow.js).
import { WEB, assert } from './_util.js';

const { rowCount, measureRun, MEASURE_BUDGET_MS } = await import(`${WEB}ui/suggestrow.js`);

Deno.test('a row with no measured build shows no count, not the ranking\'s', () => {
  assert(rowCount(null) === null, 'unmeasured');
  assert(rowCount({ walls: null, volume: 120 }) === null, 'Draw: walls unknown');
  assert(rowCount({ walls: 0, volume: 0 }) === 0 && rowCount({ walls: 4, volume: 9 }) === 4, 'measured');
});

Deno.test('measuring stops once: by a click, or when the budget runs out', async () => {
  assert(MEASURE_BUDGET_MS > 0 && MEASURE_BUDGET_MS <= 30_000, `${MEASURE_BUDGET_MS}`);
  let n = 0;
  const clicked = measureRun(() => n++, 10);
  clicked.stop(); clicked.stop();
  await new Promise((r) => setTimeout(r, 30));
  assert(n === 1, `clicked: stopped ${n} times`);
  measureRun(() => n++, 10);
  await new Promise((r) => setTimeout(r, 30));
  assert(n === 2, 'the budget did not stop it');
  const finished = measureRun(() => n++, 10);
  finished.done(); finished.stop();
  await new Promise((r) => setTimeout(r, 30));
  assert(n === 2, 'stopped after it was done');
});
