/**
 * The export menu's "3MF (Keep project)" (../threemf/project.js): shown for a part that
 * came from a slicer project, and when it can't be used, disabled with the reason on
 * its second line. The project keeps the part exactly as the file has it, so a part
 * turned, resized or cut here no longer fits it.
 */
import { offPlate } from '../threemf/project.js';
import { el } from './dom.js';
import { t } from './i18n.js';
import { lastResult, part, rotM3 } from './part.js';
import { currentPlate } from './plates.js';
import { reportScale } from './scale.js';

const upright = (m) => [1, 0, 0, 0, 1, 0, 0, 0, 1].every((v, i) => Math.abs(m[i] - v) < 1e-4);

/** Why the project can't be kept for the part on screen, translated, or null. */
function whyNot({ project, centre }) {
  if (project.why === 'finned') return t('This project already has supports from Support Fins. Open the original project instead.');
  if (project.why === 'several' || currentPlate().models.length > 1) return t('Only works with one object from the project.');
  if (project.why === 'copies') return t('This object is in the project more than once. Make each copy independent in your slicer first.');
  if (project.why === 'hidden') return t('This object is set not to print in the project.');
  if (project.why === 'cutters') return t('This project prints by object, and this object’s negative parts would cut the supports.');
  if (project.why) return t('This object can’t be changed inside its project. Use the 3MF above.');
  if (!upright(rotM3.elements) || reportScale() !== 1) return t('Turn and size the part back to how it was in the project first.');
  if (part.userData.step) return t('Turn off Bridge counterbores first: the project keeps the part as it was modelled.');
  if (lastResult && offPlate(lastResult.offset, centre)) return t('This object doesn’t sit on the plate in the project.');
  return null;
}

/** The menu is opening; `ready`: a part is loaded and no build is out. */
export function syncKeepProject(ready, hasFins) {
  const btn = el('export-project'), data = part?.geometry.userData;
  btn.hidden = !data?.project;
  if (btn.hidden) return;
  const why = whyNot(data) ?? (ready && !hasFins ? t('Add fins first.') : null);
  btn.disabled = !ready || !!why;
  el('export-project-sub').textContent = why ?? t('Keeps its plates, colors and settings');
}
