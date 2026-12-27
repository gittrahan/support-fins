/**
 * "Find better orientation" is offered under the build's own note (ui/readout.js) and on
 * the small-overhang card right below it (ui/part.js): show it once, on the note.
 */
import { t } from './i18n.js';
import { el } from './dom.js';
import { openBadge } from './toolbar.js';

export function orientChip() {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'btn sm action-chip orient-chip';
  b.textContent = t('Find better orientation');
  b.addEventListener('click', () => openBadge('suggest-badge'));
  return b;
}

/** After either place was drawn again. */
export function syncOrientChip() {
  const card = el('over-warn')?.querySelector('.fin-actions');
  if (card) card.hidden = !!el('fin-actions')?.querySelector('.orient-chip');
}
