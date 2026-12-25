/**
 * A slicer project (3MF) says what it prints at (../threemf/printsettings.js). When that
 * isn't what the page is set to, the fins don't fit its lines and layers, so say so and
 * offer to match it: one click, one undo step. Nothing is changed unasked.
 */
import { el } from './dom.js';
import { t } from './i18n.js';
import { editSettings } from './history.js';

const FIELDS = [
  ['nozzle', 'nozzle', 'nozzle'],
  ['layer-height', 'layerHeight', 'layers'],
  ['first-layer', 'firstLayer', 'first layer'],
];

/** The field's own spelling of `mm`, or null where the page can't be set to it. */
function fieldValue(f, mm) {
  if (mm === null) return null;
  if (f.options) return [...f.options].find((o) => Number(o.value) === mm)?.value ?? null;
  return mm >= Number(f.min) && mm <= Number(f.max) ? String(mm) : null;
}

/** Ask, for the model on screen; `meta` is its import's (ui/io.js), or null. */
export function syncProjectNudge(meta) {
  const box = el('project-nudge');
  const form = {}, says = [];
  if (meta?.project && !meta.projectAnswered) {
    for (const [id, key, unit] of FIELDS) {
      const v = fieldValue(el(id), meta.project[key]);
      if (v === null || Number(v) === Number(el(id).value)) continue;
      form[id] = v;
      says.push(`${v} mm ${t(unit)}`);
    }
  }
  if (!says.length) { box.replaceChildren(); return; }

  const msg = document.createElement('p');
  msg.className = 'warn-msg';
  msg.textContent = t('This project prints at {settings}, but the fins are set for something else. Match it?',
    { settings: says.join(' · ') });
  const actions = document.createElement('div');
  actions.className = 'fin-actions';
  const button = (label, onClick) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn sm action-chip';
    b.textContent = label;
    b.addEventListener('click', () => { onClick(); syncProjectNudge(meta); });
    return b;
  };
  actions.append(
    button(t('Match project'), () => editSettings(form)),
    button(t('Keep mine'), () => { meta.projectAnswered = true; }),
  );
  box.replaceChildren(msg, actions);
}
