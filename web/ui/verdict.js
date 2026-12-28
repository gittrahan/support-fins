/**
 * The status card (../verdict.js has the rules): the grams and the verdict on top, the
 * reason and its buttons under them, everything else behind "3 more notes".
 *
 * The notes other modules write (small overhangs, "prints clean lying flat")
 * sit in the same fold, so they are counted from what is on the page. With no verdict to
 * read first -- fins off, or nothing drawn yet -- there is no fold: the notes just show.
 */
import { verdictOf } from '../verdict.js';
import { el } from './dom.js';
import { t, tn, currentLang } from './i18n.js';
import { islandsUnheld } from './islands.js';
import { sentence, sentences } from './sentences.js';

const card = el('receipt'), line = el('verdict'), fold = el('notes'), btn = el('notes-btn');
const list = el('s-fin-more');
let level = '';
let open = false;      // the user's own choice, kept from build to build

const words = () => ({
  stop: t('Fix this first'), check: t('Check before printing'),
  placed: t('Fins placed'), clear: t('No supports needed'),
  stale: sentence(t('generating supports…'), currentLang),
})[level] ?? '';

/** Notes with something in them that no rule hides (a fold's own hiding doesn't count). */
function count() {
  const shown = (e) => (e.textContent.trim() !== '' && getComputedStyle(e).display !== 'none');
  return list.children.length + [...fold.querySelectorAll('[data-note]')].filter(shown).length;
}

function draw() {
  el('status').dataset.verdict = level;
  const say = words();
  if (line.textContent !== say) line.textContent = say;    // (role=status: said once)
  line.hidden = !level;
  card.hidden = !level && !el('s-fin-note').textContent && el('fin-actions').hidden && el('r-main').hidden;
  const n = level ? count() : 0;
  btn.setAttribute('aria-disabled', String(level === 'stale'));
  if (level === 'stale') {              // the count of the build under way isn't known yet
    fold.hidden = !open || !n;
    return;
  }
  btn.hidden = !n;
  btn.textContent = open ? t('Hide notes') : tn('{n} more note', '{n} more notes', n);
  btn.setAttribute('aria-expanded', String(open));
  fold.hidden = !!level && (!open || !n);
}

/** A build is on screen, or none (`notes` empty, nothing `placed` or `clear`). */
export function showVerdict(notes, on) {
  const v = verdictOf(notes, { ...on, midair: !!on && islandsUnheld() > 0 });
  level = v.level;
  el('status').classList.toggle('flat-said', !!on?.flatSaid);    // (hides the part's own flat note)
  el('s-fin-note').textContent = sentences(v.say, currentLang);
  list.replaceChildren(...v.more.map((m) => {
    const li = document.createElement('li');
    li.textContent = sentence(m, currentLang);
    return li;
  }));
  draw();
}

/** A build is under way: its messages belong to the last pose, so they go. */
export function staleVerdict() {
  if (level === 'stale') return;
  level = 'stale';
  el('status').classList.remove('flat-said');
  el('s-fin-note').textContent = '';
  list.replaceChildren();
  draw();
}

btn.addEventListener('click', () => {
  if (level === 'stale') return;
  open = !open;
  draw();
  if (open) fold.scrollIntoView({ block: 'nearest' });    // the rail scrolls when it's full
});
new MutationObserver(draw).observe(fold, { childList: true, characterData: true, subtree: true });
