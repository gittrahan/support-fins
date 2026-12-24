// One click selects one support, and never one hidden behind the part (web/ui/select.js).
import { WEB, assert } from './_util.js';

const { inFront, selectionKind } = await import(`${WEB}ui/select.js`);

Deno.test('a support behind the part is not picked; one in front of it, or alone, is', () => {
  const fin = { distance: 10 };
  assert(inFront(fin, { distance: 8 }) === null, 'picked through the part');
  assert(inFront(fin, { distance: 12 }) === fin && inFront(fin, null) === fin, 'lost a visible support');
  assert(inFront(undefined, { distance: 8 }) === null, 'no hit');
});

Deno.test('claiming one selection drops the other, so one Delete removes one thing', () => {
  let fin = false, wall = false;
  const claimFin = selectionKind('fin', () => { fin = false; });
  const claimWall = selectionKind('wall', () => { wall = false; });
  claimFin(); fin = true;
  claimWall(); wall = true;
  assert(!fin && wall, 'the fin stayed selected beside the brace');
  claimFin(); fin = true;
  assert(fin && !wall, 'the brace stayed selected beside the fin');
});
