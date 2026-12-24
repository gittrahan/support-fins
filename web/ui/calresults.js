// The Calibrate menu's "Apply test print results" form (../calresults.js says what each
// result sets). Every row starts at No change, and Apply writes only the rows picked,
// as one undo step.
import { el } from './dom.js';
import { t, tn } from './i18n.js';
import { editSettings } from './history.js';
import { RESULTS, resultSettings } from '../calresults.js';

const fields = Object.keys(RESULTS).map((k) => [k, el(`cal-${k}`)]);
const apply = el('cal-apply-btn'), status = el('cal-status');
const picks = () => Object.fromEntries(fields.map(([k, f]) => [k, f.value]));

// The ledges are marked in mm, printed at 0.2 mm layers, but what each tells is a count of
// empty layers -- so a choice says both, and one too wide for the layers now isn't offered.
function syncGapChoices() {
  for (const o of el('cal-gap').options) {
    if (!o.value) continue;
    const n = Number(o.value);
    o.textContent = tn('{n} layer ({mm} mm)', '{n} layers ({mm} mm)', n, { mm: (n * 0.2).toFixed(1) });
    o.disabled = [...el('gap').options].find((g) => g.value === o.value).disabled;
  }
}
window.addEventListener('languagechange', syncGapChoices);
el('calibrate').addEventListener('click', syncGapChoices);
syncGapChoices();

function sync() {
  apply.disabled = !fields.some(([, f]) => f.value);
  status.textContent = '';
}
for (const [, f] of fields) f.addEventListener('change', sync);

apply.addEventListener('click', () => {
  editSettings(resultSettings(picks()));
  for (const [, f] of fields) f.value = '';      // a second Apply must not undo a later hand edit
  sync();
  status.textContent = t('Applied ✓');
});
el('calibrate').addEventListener('click', () => { status.textContent = ''; });
sync();
