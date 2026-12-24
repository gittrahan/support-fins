/**
 * The tip that another way up needs far less support (../orient-nudge.js decides).
 *
 * Once per part: when a freshly loaded part's first supports land, the poses are ranked
 * in the background, the list ready for when Suggest is opened. It never turns the
 * part by itself, and a part already turned (by hand, or saved that way) is left alone.
 */
import { t, tn } from './i18n.js';
import { el } from './dom.js';
import { layerVerdict } from '../orient.js';
import { orientNudge, NUDGE } from '../orient-nudge.js';
import { meshVolumeMM3 } from '../measurepose.js';
import { part, topology, lastResult } from './part.js';
import { finMode, finsVisible, materialDensity } from './settings.js';
import { lastBuilt, buildPending, activeAdded } from './finbuild.js';
import { drawnWalls } from './walls.js';
import { fmtGrams } from './readout.js';
import { settled, told } from './posechoice.js';
import { applyBest, onSuggestCleared, rankQuietly, figuresHold } from './suggest.js';

const tip = el('orient-tip');
let shown = null;                // { nudge, best } on screen

const asLoaded = () => Math.abs(part.quaternion.w) > 1 - 1e-9;

function hide() {
  shown = null;
  tip.hidden = true;
}

function render() {
  const { nudge, best } = shown;
  const now = fmtGrams(nudge.grams);
  const lines = [nudge.kind === 'free'
    ? t('Turned another way, this part needs no supports ({now} g now).', { now })
    : t('Turned another way, this part needs {best} g of supports instead of {now} g (−{pct}%).',
      { now, best: fmtGrams(nudge.bestGrams), pct: nudge.pct })];
  if (best.holes) lines.push(`${tn('{n} rough hole', '{n} rough holes', best.holes)}.`);
  // the ranking is for printability, not strength
  if (best.size && layerVerdict(best.size).posture === 'weak') {
    lines.push(t('It prints tall, though, the weaker direction, so check the Strength arrow if it bears a load.'));
  }
  el('orient-tip-msg').textContent = lines.join(' ');
  tip.hidden = false;
}

function consider() {
  if (shown && !figuresHold()) hide();       // a setting changed: those weights are another build's
  if (!part || !lastResult || !lastBuilt || settled.has(part)
      || !finsVisible || finMode === 'draw' || drawnWalls.length || buildPending()) return;
  settled.add(part);
  if (!asLoaded() || topology.nFaces > NUDGE.maxFaces || !(lastResult.overArea >= NUDGE.minOver)) return;
  const on = part;
  rankQuietly((best, figure) => {
    if (part !== on || !asLoaded() || !lastResult || buildPending() || !figuresHold()) return;
    const grams = (mm3) => mm3 * materialDensity / 1000;
    const nudge = orientNudge({ overArea: lastResult.overArea, grams: grams(meshVolumeMM3(activeAdded())),
                                best, bestGrams: grams(figure?.volume), bestWalls: figure?.walls,
                                bare: lastBuilt.bare?.area, bestBare: figure?.bare });
    if (!nudge) return;
    shown = { nudge, best };
    told.add(part);
    render();
  });
}

document.addEventListener('supportschange', consider);
for (const type of ['input', 'change']) document.addEventListener(type, () => { if (shown && !figuresHold()) hide(); });
onSuggestCleared(hide);          // a new part, a turn, an undo
el('orient-tip-apply').addEventListener('click', applyBest);
el('orient-tip-dismiss').addEventListener('click', hide);
window.addEventListener('languagechange', () => { if (shown) render(); });
