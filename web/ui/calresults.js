// The Calibrate menu's "Apply test print results" form (../calresults.js says what each
// result sets). Every row starts at No change, and Apply writes only the rows picked,
// as one undo step.
import { el } from './dom.js';
import { t } from './i18n.js';
import { editSettings } from './history.js';
import { RESULTS, resultSettings } from '../calresults.js';

const fields = Object.keys(RESULTS).map((k) => [k, el(`cal-${k}`)]);
const apply = el('cal-apply-btn'), status = el('cal-status');
const picks = () => Object.fromEntries(fields.map(([k, f]) => [k, f.value]));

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
