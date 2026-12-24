/**
 * Why a wall you just tried to place wasn't, said where you clicked. The readout says it
 * too, but in a corner far from the pointer, where it was missed (GitHub #526). Goes on
 * the next press, or by itself.
 */
import { el } from './dom.js';
const SHOW_MS = 6000;
const tip = el('refuse-tip');
let at = [0, 0], timer = 0;
const hide = () => { clearTimeout(timer); tip.classList.remove('show'); };
for (const type of ['pointerdown', 'pointerup']) {
  addEventListener(type, (e) => {
    at = [e.clientX, e.clientY];
    if (type === 'pointerdown') hide();
  }, true);
}
addEventListener('keydown', hide, true);
export function sayRefused(text) {
  tip.textContent = text;
  tip.style.left = '0px';   // measured clear of the right edge, or it would wrap narrower
  const w = tip.offsetWidth, h = tip.offsetHeight;
  tip.style.left = `${Math.max(8, Math.min(at[0] + 14, innerWidth - w - 8))}px`;
  tip.style.top = `${Math.max(8, Math.min(at[1] + 18, innerHeight - h - 8))}px`;
  tip.classList.add('show');
  clearTimeout(timer);
  timer = setTimeout(hide, SHOW_MS);
}
