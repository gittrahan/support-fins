/** What a Suggest row may show, and how long its figures are measured for
 *  (ui/suggest.js). Pure. */

/** The fins on a row: the measured build's, or null (show no count). The ranking's own
 *  count is from a default-settings build, so it never stands in. */
export const rowCount = (figure) => figure?.walls ?? null;

/** Measuring is one build per listed pose. Timed on 76k-250k face models: every Auto
 *  build and most Full ones land within 15 s; a 250k-face figure in Full took 9, 9 and
 *  24 s, so it gets its first row and the rest show no figures. */
export const MEASURE_BUDGET_MS = 15_000;

/** A measuring run: `stop()` (a row click) or the budget calls `onStop` once;
 *  `done()` when it ended by itself. */
export function measureRun(onStop, budget = MEASURE_BUDGET_MS) {
  let live = true;
  const done = () => { live = false; clearTimeout(timer); };
  const stop = () => { if (!live) return; done(); onStop(); };
  const timer = setTimeout(stop, budget);
  return { stop, done };
}
