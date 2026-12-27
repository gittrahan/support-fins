// The line above the Suggest rows speaks for the row picked, or else for the best pose by
// name (web/ui/suggestnote.js). It once said "This way up it needs no fins, 0 g." of the
// best pose after a 19 g one was picked.
import { assertEquals } from 'jsr:@std/assert';
import { WEB, assert } from './_util.js';

const { suggestNote, supportTier } = await import(`${WEB}ui/suggestnote.js`);

const flat = { x: 40, y: 40, z: 10 };
const free = { seating: 'face', regions: 0, holes: 0, bore: 0, size: flat, figure: { walls: 0, volume: 0 } };
const heavy = { seating: 'face', regions: 3, holes: 0, bore: 2, size: flat, figure: { walls: 6, volume: 15000 } };
const clean = { ...heavy, bore: 0 };
const note = (poses, picked, curBore = 0) => suggestNote(poses, picked, {
  figureOf: (c) => c.figure, curBore, gramsOf: (mm3) => String(mm3 / 1000) });
const PLAIN = { text: 'Click a pose to turn the part.', good: false };

Deno.test('the note is the picked pose\'s, not the best one\'s', () => {
  assertEquals(note([free, heavy], 1), PLAIN);
  assertEquals(note([heavy, free], 1), { text: 'This way up it needs no fins, 0 g.', good: true });
  assertEquals(note([free, heavy], 0), { text: 'This way up it needs no fins, 0 g.', good: true });
});

Deno.test('with nothing picked it names the best pose: the part is not that way up', () => {
  assertEquals(note([free, heavy], -1), { text: 'The best pose needs no fins, 0 g. Click a pose to turn the part.', good: true });
  assertEquals(note([heavy, free], -1), PLAIN);
  assert(note([clean], -1, 1).text.startsWith('In the best pose the bores point up'), 'bores, best');
  assertEquals(note([{ ...clean, figure: { walls: 0, volume: 50 } }], 0, 1), PLAIN);     // no fins: those grams are the pad's
  assert(/^This way up the bores .*\(15 g of fins/.test(note([clean], 0, 1).text), 'bores, picked');
});

Deno.test('no weight is stated before it is known, and the caveats stay with their pose', () => {
  assertEquals(note([{ ...free, figure: null }], 0), PLAIN);
  const tall = { ...free, holes: 1, size: { x: 10, y: 10, z: 80 } };
  assert(/a bit rough\. It prints tall/.test(note([free, tall], 1).text), 'caveats');
  assert(!/rough|tall/.test(note([free, tall], 0).text), 'another pose\'s caveats');
});

Deno.test('no verdict for a pose on a point, with a pad to print, or with no bores to clear', () => {
  assert(supportTier({ ...free, seating: 'point' }, null, 0) === null, 'on a point');
  assert(supportTier(free, { walls: 0, volume: 50 }, 0) === null, 'a bed pad is not free');
  assert(supportTier(clean, clean.figure, 0) === null, 'nothing to clear');
  assert(supportTier({ ...heavy, bore: null }, heavy.figure, 1) === null, 'bores unknown');
});
