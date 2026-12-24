/**
 * The notes under the clearance fields that have nothing to act on in the supports
 * on screen (../clearnotes.js), refreshed with every build and hand-placed wall.
 */
import { idleClearances } from '../clearnotes.js';
import { el } from './dom.js';
import { builtRequest } from './finbuild.js';
import { part } from './part.js';
import { drawnWalls, drawShown } from './walls.js';
import { finMode, finsVisible } from './settings.js';

function sync() {
  const on = finsVisible && !!part;
  const req = on ? builtRequest() : null;
  // a rebuild in flight keeps the last answer, so typing a number doesn't flicker it
  if (on && !req) return;
  const idle = idleClearances({
    built: req?.built, walls: finMode !== 'draw', padStyle: el('bed-pad').value,
    drawn: drawShown() ? drawnWalls.filter((w) => w.ok) : [],
  });
  el('bottom-idle-note').hidden = !idle.bottom || el('bottom-gap-fld').hidden;
  el('pad-idle-note').hidden = !idle.pad;
}
document.addEventListener('supportschange', sync);
document.addEventListener('partchange', () => queueMicrotask(sync));   // (removing the model builds nothing)
el('fin-opts').addEventListener('change', sync);
