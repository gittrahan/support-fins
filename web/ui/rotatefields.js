/**
 * X, Y and Z rotation in degrees, in the Rotate popover: type an angle, step it with the
 * - and + buttons (hold to keep turning) or the arrow keys, or turn a quarter with
 * +90. A step is 1, 5 or 45 degrees (45: leaning a part
 * back is the usual turn), by the switch above them. The angles are the
 * pose itself, not a turn to add, so 90 means exactly 90; they follow the rings, the
 * Reset, Lay a face flat, Suggest and undo. The math is web/poseangles.js.
 */
import { el } from './dom.js';
import { part, poseAngles, setPoseAngles, setTurning, shade } from './part.js';
import { histPush, beginGesture, commitGesture } from './history.js';
import { clearSuggestionMark } from './suggest.js';
import { onLockChange } from './lock.js';
import { tidyAngle } from '../poseangles.js';

const AXES = ['x', 'y', 'z'];
const STEPS = [1, 5, 45];        // degrees a click, by the switch
const STEP_KEY = 'sf.turnStep';
const QUARTER = 90;
const HOLD_MS = 400;         // held this long, the button repeats
const REPEAT_MS = { 1: 60, 5: 120, 45: 400 };   // by step: a big one at the fast rate overshoots
const TYPE_MS = 500;         // a pause in typing turns the part, without Enter

let step = 5;
try {
  const saved = Number(localStorage.getItem(STEP_KEY));
  if (STEPS.includes(saved)) step = saved;
} catch { /* storage off */ }
const stepBtns = [...document.querySelectorAll('#pose-fields button[data-step]')];
const syncStep = () => stepBtns.forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.step) === step)));
for (const b of stepBtns) {
  b.addEventListener('click', () => {
    step = Number(b.dataset.step);
    try { localStorage.setItem(STEP_KEY, String(step)); } catch { /* storage off */ }
    syncStep();
  });
}
syncStep();

const inputs = AXES.map((a) => el(`pose-${a}`));

/** Show the pose. The field being typed in is left alone, unless `all`. */
function render(all = false) {
  if (!part) return;
  const now = poseAngles();
  inputs.forEach((input, k) => {
    if (all || k !== typing) input.value = String(now[k]);
  });
}

/** Axis `k` to `deg`; false when it is there already. */
function turnTo(k, deg) {
  const now = poseAngles(), v = tidyAngle(deg);
  if (v === now[k]) return false;
  now[k] = v;
  setPoseAngles(now);
  el('rot-delta').textContent = '';
  clearSuggestionMark();
  return true;
}

/** One turn of axis `k` by `by` degrees: its own undo step. */
function turnBy(k, by) {
  if (!part || hold) return;
  histPush();
  turnTo(k, poseAngles()[k] + by);
  shade();
}

// ---- typing
let typing = -1, typeTimer = 0;
function typed(k) {
  const text = inputs[k].value.trim(), v = Number(text);
  if (!part || text === '' || !Number.isFinite(v) || tidyAngle(v) === poseAngles()[k]) return;
  histPush();
  turnTo(k, v);
  shade();
}
inputs.forEach((input, k) => {
  input.addEventListener('input', () => {
    typing = k;
    clearTimeout(typeTimer);
    typeTimer = setTimeout(() => typed(k), TYPE_MS);
  });
  // the arrow keys step as the buttons do, from what is typed so far
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    clearTimeout(typeTimer);
    if (typing === k) typed(k);
    typing = -1;
    turnBy(k, e.key === 'ArrowUp' ? step : -step);
    render(true);
  });
  // Enter or leaving the field: now, and tidy what it says
  input.addEventListener('change', () => {
    clearTimeout(typeTimer);
    typed(k);
    typing = -1;
    render(true);
  });
  // (junk typed and left can end without a change event)
  input.addEventListener('blur', () => { clearTimeout(typeTimer); typing = -1; render(true); });
});

// ---- the - and + buttons
let hold = null;             // { k, by, snap, turned, timer }
function holdStep() {
  const t0 = performance.now();
  if (turnTo(hold.k, poseAngles()[hold.k] + hold.by)) hold.turned = true;
  shade();
  return performance.now() - t0;
}
function repeat() {
  const ms = holdStep();
  hold.timer = setTimeout(repeat, Math.max(REPEAT_MS[step], ms * 2));   // a heavy part: leave frames between
}
/** Released: one undo step for the whole turn, and the fins built once for it. */
function release() {
  if (!hold) return;
  const { snap, turned, timer } = hold;
  clearTimeout(timer);
  hold = null;
  setTurning(false);
  commitGesture(snap, turned);
  if (part) shade();
}
for (const btn of document.querySelectorAll('#pose-fields button[data-axis]')) {
  const k = AXES.indexOf(btn.dataset.axis), dir = Number(btn.dataset.by);
  btn.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !part || hold) return;
    // finish a number still being typed first: its blur would come after this
    if (typing >= 0) inputs[typing].blur();
    hold = { k, by: dir * step, snap: beginGesture(), turned: false, timer: 0 };
    setTurning(true);
    holdStep();
    hold.timer = setTimeout(repeat, HOLD_MS);
  });
  // from the keyboard (a pointer's click has a detail, and was handled above)
  btn.addEventListener('click', (e) => {
    if (e.detail === 0) turnBy(k, dir * step);
  });
  btn.addEventListener('contextmenu', (e) => { if (hold) e.preventDefault(); });   // a long touch
}
for (const btn of document.querySelectorAll('#pose-fields button[data-quarter]')) {
  btn.addEventListener('click', () => turnBy(AXES.indexOf(btn.dataset.quarter), QUARTER));
}
for (const type of ['pointerup', 'pointercancel', 'blur']) addEventListener(type, release);
onLockChange((locked) => { if (locked) release(); });

// every new pose, however it was made (part.js sends this with each Size row)
document.addEventListener('partsizechange', () => render());
render(true);
