import { t, tn } from './i18n.js';
/**
 * Suggest orientation: rank a few printable poses, list them with their fin count
 * and the "no support" / "bores clean" verdicts, and turn the part on a click.
 */
import * as THREE from 'three';
import { suggestOrientations, layerVerdict } from '../orient.js';
import { measurable } from '../measurepose.js';
import { el } from './dom.js';
import { addBadge } from './toolbar.js';
import { histPush } from './history.js';
import { part, topology, threshold, shade } from './part.js';
import { materialDensity } from './settings.js';
import { lastBuilt, supportTunables, workerTopology } from './finbuild.js';
import { fmtGrams } from './readout.js';
import { figureRequest, figureKey } from './suggestfigures.js';
import { rowCount, measureRun } from './suggestrow.js';

const _sm4 = new THREE.Matrix4();
let suggestions = [];

// The tip that another way up is better (ui/orientnudge.js) goes with whatever made the
// ranking's top pose news: a turn, an undo, a new part.
let cleared = () => {};
export const onSuggestCleared = (f) => { cleared = f; };

/** Turn the part to a suggested pose. `rot` is a column-major 3x3. */
export function applySuggestion(rot) {
  cleared();
  histPush();
  // Matrix4.set takes ROW-major args; rot is column-major (THREE.Matrix3 order).
  _sm4.set(rot[0], rot[3], rot[6], 0,
           rot[1], rot[4], rot[7], 0,
           rot[2], rot[5], rot[8], 0,
           0, 0, 0, 1);
  part.quaternion.setFromRotationMatrix(_sm4);
  el('rot-delta').textContent = '';
  shade();
}

// Walls the CURRENT pose stands inside a bore/slot (props flagged inBore). They
// print fine but have to be pulled out of the hole, so we celebrate a pose for
// CLEARING the bores only when the current one has any -- the "points the holes
// up" verdict never fires on a part with no bores. Set before renderSuggestions runs.
let suggestCurBore = 0;

// The settings the rows' figures were measured under (suggestfigures.js figureKey).
// While the page's differ, a click would build something else: no figure is shown.
let figuresFor = null;
let shownFor = '';
export const figuresHold = () => figuresFor !== null && figureKey() === figuresFor;

/**
 * The "best support is no support" verdict for a suggested pose — the product's
 * whole thesis made a first-class outcome instead of a gray "0 fins". Two tiers:
 *   free      — the pose needs NO support fins at all (regions === 0): 0 g added.
 *               A leftover rough sliver (c.holes) is a cosmetic caveat, not a
 *               support cost, so it's mentioned but doesn't disqualify the win.
 *   holeclean — it still needs external fins, but every bore prints support-free,
 *               so there is nothing to pull out of a hole afterwards. This is the
 *               "point the bore up" win.
 * Returns null for an ordinary supported pose, so the caller falls back to the
 * normal confidence line.
 */
function noSupportVerdict(c, fig) {
  // no overhang can still mean a bed pad, or walls under island starts: then it's
  // not free. `note` is null when the grams it states aren't known.
  if (c.regions === 0 && !(fig && (fig.walls > 0 || fig.volume > 0))) {
    const rough = c.holes ?? 0;
    const roughCaveat = rough ? ` ${t('One small spot may print a bit rough.')}` : '';
    // The suggester ranks for printability, not strength (it can't know the load).
    // If this pose also stands the part's long axis up the layers, that's the weak
    // print direction, so add a heads-up and point at the Strength arrow.
    const lv = c.size ? layerVerdict(c.size) : null;
    const strengthCaveat = lv?.posture === 'weak'
      ? ` ${t('It prints tall, though, the weaker direction, so check the Strength arrow if it bears a load.')}`
      : '';
    return { tier: 'free', badge: t('No support'),
      note: fig ? `${t('This way up it needs no fins, 0 g.')}${roughCaveat}${strengthCaveat}` : null };
  }
  // bore is null when Suggest ranked without fin builds (a huge part): unknown, no claim
  if (c.regions > 0 && c.bore === 0 && suggestCurBore > 0) {
    return { tier: 'holeclean', badge: t('Bores clean'),
      // no fins counted: the grams are the pad's, or Draw's unknown walls
      note: fig?.walls > 0 ? t("This way up the bores point up, so there's no support to pull out of a hole ({grams} g of fins, all on the outside).",
        { grams: fmtGrams(fig.volume * materialDensity / 1000) }) : null };
  }
  return null;
}

function renderSuggestions() {
  const list = el('suggest-list');
  list.replaceChildren();
  const hold = figuresHold();
  shownFor = `${hold} ${materialDensity}`;
  suggestions.forEach((c, i) => {
    const fig = hold ? c.figure ?? null : null;
    const pending = hold && c.pending;
    const row = document.createElement('button');
    row.className = 'btn suggest-row';
    const point = c.seating === 'point';
    const walls = rowCount(fig);
    // `pending`: the build a click here would run is still being measured. The grams
    // wait for it, so they are what turning the part this way really adds.
    const overs = pending ? ' · …'
      : walls === null ? '' : ` · ${walls === 0 ? t('no fins') : tn('{n} fin', '{n} fins', walls)}`;
    const gramsTxt = fig && fig.volume > 0
      ? ` · ${fmtGrams(fig.volume * materialDensity / 1000)} g` : '';
    // Rough holes = the small hole/slot/bore-top overhangs this pose leaves
    // unsupported (dropped slivers). Showing it is what makes a hole-friendly
    // pose legible: "Best · 12 rough" over "#3 · 561".
    const rough = c.holes ?? 0;
    const roughTxt = rough ? ` · ${tn('{n} rough hole', '{n} rough holes', rough)}` : '';
    // A support-free pose is the headline outcome, not a footnote — badge it green
    // instead of letting it read as a dull "no overhangs → 0 fins".
    const verdict = point || pending ? null : noSupportVerdict(c, fig);
    // The support-free win is already carried by the green left border (.free) and
    // the "no fins" text, so its badge would just be noise. The "Bores clean" win
    // isn't obvious from the line, so that one earns a badge -- flowed inline so it
    // wraps with the text instead of floating to a lonely top-right corner.
    const badge = verdict?.tier === 'holeclean' ? ` <span class="sr-badge">${verdict.badge}</span>` : '';
    // One tight line per pose: rank · height · fins · grams · rough holes. Bed area was
    // dropped to fit -- height already stands in for how it sits.
    const tail = point ? ` · ${t('can’t print (on a point)')}` : roughTxt;
    row.innerHTML =
      `<span class="sr-rank">${i === 0 ? t('Best') : `#${i + 1}`}</span>` +
      `<span class="sr-line">${c.height.toFixed(0)} mm${overs}${gramsTxt}${tail}${badge}</span>`;
    if (point) row.classList.add('bad');
    if (verdict?.tier === 'free') row.classList.add('free');
    row.addEventListener('click', () => {
      measuring?.stop();      // the click's own build is next: don't run one alongside it
      applySuggestion(c.rot);
      [...list.children].forEach((r, j) => r.classList.toggle('active', j === i));
    });
    list.append(row);
  });
  list.hidden = false;
}

/** Lead with the win when the best pose needs no support (or clears every bore);
 *  otherwise fall back to the honest confidence line. */
function renderNote() {
  const note = el('suggest-note'), best = suggestions[0];
  const hold = figuresHold();
  const verdict = best.seating === 'point' || (hold && best.pending) ? null
    : noSupportVerdict(best, hold ? best.figure ?? null : null);
  note.textContent = verdict?.note ?? t('Click a pose to turn the part.');
  note.className = verdict?.note ? 'hint good' : 'hint';
}

/** Draw the rows and the note again, keeping the row picked. */
function redraw() {
  const list = el('suggest-list');
  if (list.hidden || !suggestions.length) return;
  const picked = [...list.children].findIndex((r) => r.classList.contains('active'));
  renderSuggestions();
  list.children[picked]?.classList.add('active');
  renderNote();
}
// a build, a removed fin or a setting can change what a click would add
function redrawIfStale() {
  if (!el('suggest-list').hidden && shownFor !== `${figuresHold()} ${materialDensity}`) redraw();
}
document.addEventListener('supportschange', redrawIfStale);
// and at once on a field or box, not when its build lands (these run after its own listener)
for (const type of ['input', 'change']) document.addEventListener(type, redrawIfStale);

/** The ranking on show, kept with a plate that is not being edited (ui/plates.js);
 *  null when there is none. A ranking still running is not kept: it stops. */
export function suggestState() {
  const list = el('suggest-list');
  if (list.hidden || !suggestions.length) return null;
  const note = el('suggest-note');
  // (leaving the plate stops the measuring: those rows show no figures)
  return { suggestions: suggestions.map((c) => ({ ...c, pending: false })), bore: suggestCurBore, figuresFor, picked: [...list.children].findIndex((r) => r.classList.contains('active')),
           note: note.textContent, cls: note.className };
}
/** Put a kept ranking back once its part is live again. */
export function restoreSuggestions(s) {
  if (!s) return;
  suggestions = s.suggestions;
  suggestCurBore = s.bore;
  figuresFor = s.figuresFor;
  renderSuggestions();
  el('suggest-list').children[s.picked]?.classList.add('active');
  const note = el('suggest-note');
  note.textContent = s.note;
  note.className = s.cls;
}

/** Clear the suggestion results entirely (new part, or a manual turn that
 *  invalidates the ranking). Folding the toolbar popover does NOT come through
 *  here -- it only hides what's already there. */
export function hideSuggestions() {
  // A ranking still running belongs to what is being cleared (a new part, an undo,
  // a reset): drop it, so its list doesn't pop up after the action that cleared it.
  cancelRanking?.();
  cleared();
  el('suggest-list').hidden = true;
  el('suggest-list').replaceChildren();
  const note = el('suggest-note');
  note.textContent = '';
  note.className = 'hint';
}

/** A manual turn (ring drag, typed angle, lay flat) moves the part off the pose the
 *  highlighted row stands for, so drop the highlight. The ranking doesn't depend
 *  on the pose, so the list stays and any row can still be clicked. */
export function clearSuggestionMark() {
  cleared();
  for (const r of el('suggest-list').children) r.classList.remove('active');
}

/**
 * Rank the part's poses off the page thread (web/suggestworker.js): a big part took
 * 15-35 s and froze the page doing it here. The Worker gets the same tunables an
 * Auto build sends, so it scores with the page's gap, pad and nozzle. If no Worker
 * can run (file://, a clone or worker failure) it ranks here, as it always did.
 * The Worker reports progress after every pose (`onProgress(fraction)`), shown on
 * the button so a long ranking reads as working, not stuck. After the ranking the
 * Worker goes on to measure Auto's fins for the poses it listed: `onMeasured(m)` per
 * pose, `onMeasured(null)` when it stops. Ranking inline measures nothing.
 */
let rankId = 0;
let cancelRanking = null;   // drops the ranking in flight; it then resolves to null
let measuring = null;       // the measureRun after a ranking: its rows are still "…"
function rankPoses(topo, thr, figures, onProgress, onMeasured, quiet) {
  measuring?.stop();
  cancelRanking?.();   // the last ranking may still be measuring
  let cancelled = false;
  const inline = () => new Promise((resolve, reject) => {
    // let the button repaint before the solve blocks the thread
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (cancelled) { resolve(null); return; }
      try { resolve({ ...suggestOrientations(topo, { top: 3, threshold: thr }), inline: true }); } catch (err) { reject(err); }
    }));
  });
  let w = null;
  try {
    w = new Worker(new URL('../suggestworker.js', import.meta.url), { type: 'module' });
  } catch { /* no Worker here: rank inline */ }
  const id = ++rankId;
  return new Promise((resolve) => {
    let ranked = false;    // answered: from here on the Worker only measures
    const cancel = () => { cancelled = true; finish(null); };
    let run = null;
    const done = () => { run?.done(); if (cancelRanking === cancel) cancelRanking = null; };
    const finish = (v) => { done(); w?.terminate(); resolve(v); };
    // inline stays cancellable until it runs: it checks `cancelled` first
    // the inline run reports no progress: drop a stale "Ranking… 40%" first
    const fallBack = () => {
      w?.terminate(); w = null;
      // nobody asked: not worth freezing the page for (Suggest opened meanwhile: they have now)
      if (quiet && el('suggest-pop').hidden) { finish(null); return; }
      onProgress?.(null);
      resolve(inline().finally(done));
    };
    cancelRanking = cancel;
    if (!w) { fallBack(); return; }
    w.onmessage = (e) => {
      if (e.data.id !== id) return;
      if (e.data.measured) { onMeasured(e.data.measured); return; }
      if (ranked) { finish(null); onMeasured(null); return; }      // done, or a build threw
      if (e.data.progress !== undefined) { onProgress?.(e.data.progress); return; }
      if (e.data.error) { console.warn('suggest worker failed; ranking inline', e.data.error); fallBack(); return; }
      ranked = true;
      if (figures) run = measuring = measureRun(() => { finish(null); onMeasured(null); });
      resolve(e.data.ranked);
    };
    w.onerror = (e) => {
      e.preventDefault();
      if (ranked) { finish(null); onMeasured(null); } else fallBack();
    };   // handled: no error badge
    w.onmessageerror = () => fallBack();
    // without the page's caches (finbuild.js). `vid` stays for the figures: Full
    // coverage finds each pose's island starts with it, and counterbores need it
    const msg = (from) => figures ? { ...workerTopology(from), vid: from.vid } : workerTopology(from);
    // a part with counterbore steps cut in is measured as modelled (counterbores.js)
    const asModelled = part?.userData.step?.uncut.topology;
    try {
      w.postMessage({ id, topology: msg(topo), threshold: thr, tunables: supportTunables(),
                      figures, uncut: figures && asModelled ? msg(asModelled) : undefined });
    } catch (err) {
      console.warn('suggest worker postMessage failed; ranking inline', err);
      fallBack();
    }
  });
}

/** Rank without being asked (ui/orientnudge.js): the same list, ready behind the folded
 *  Suggest popover. `onBest(best, figure)` once the top pose's supports are measured. */
export function rankQuietly(onBest) {
  if (el('suggest-list').hidden && !el('suggest-orient').disabled) runSuggest(onBest);
}
/** Turn to the top pose, as clicking its row does. */
export const applyBest = () => el('suggest-list').firstElementChild?.click();

let quietList = false;      // the list up was ranked without being asked
function runSuggest(onBest = null) {
  if (!part || !topology) return;
  quietList = !!onBest;
  const btn = el('suggest-orient');
  btn.disabled = true; btn.textContent = t('Ranking…');
  const topo = topology;
  // Walls the current pose stands inside a bore -- the baseline the "points the
  // bores up" verdict measures its win against.
  const curBore = (lastBuilt?.props ?? []).filter((q) => q.inBore).length;
  const progress = (f) => { if (btn.disabled) btn.textContent = f === null ? t('Ranking…') : `${t('Ranking…')} ${Math.round(f * 100)}%`; };
  let candidates = [];
  // the figures for a listed pose; null: no more are coming
  const fillMeasured = (m) => {
    if (suggestions !== candidates) return;     // another list is up
    if (m) Object.assign(candidates[m.i], { figure: m.figure, pending: false });
    else for (const c of candidates) c.pending = false;
    redraw();
    if (m?.i === 0) onBest?.(candidates[0], m.figure);
  };
  const figures = figureRequest(), key = figureKey();
  rankPoses(topo, threshold, figures, progress, fillMeasured, !!onBest).then((ranked) => {
    // cancelled (hideSuggestions), or a different part was loaded while it ranked
    if (!ranked || topo !== topology) return;
    const { confidence } = ranked;
    candidates = suggestions = ranked.candidates;
    figuresFor = ranked.inline || !figures ? null : key;
    if (figuresFor !== null) for (const c of candidates) c.pending = measurable(c);
    suggestCurBore = curBore;
    if (!candidates.length || confidence === 'none') {
      el('suggest-list').hidden = true;
      el('suggest-note').textContent = confidence === 'none'
        ? t('No printable orientation: this part balances on a point at every angle.')
        : t('Nothing to suggest for this part.');
    } else {
      renderSuggestions();
      renderNote();
    }
  }).catch((err) => {
    console.error('Suggest orientation failed', err);
  }).finally(() => {
    btn.disabled = false; btn.textContent = t('Suggest orientation');
  });
}

el('suggest-orient').addEventListener('click', () => runSuggest());

// Its badge in the view toolbar (toolbar.js): opening it runs ranking immediately
// if no list is showing yet; folding keeps the list intact for next time.
addBadge('suggest-badge', {
  pop: 'suggest-pop',
  onOpen: () => {
    // a list ranked before the settings changed would open with no figures: rank again
    const stale = quietList && !figuresHold() && figureRequest();
    if (part && topology && (el('suggest-list').hidden || stale) && !el('suggest-orient').disabled) runSuggest();
  },
});

window.addEventListener('languagechange', () => { const btn = el('suggest-orient'); if (btn) btn.textContent = btn.classList.contains('open') ? t('Suggest orientation ▾') : t('Suggest orientation'); });
