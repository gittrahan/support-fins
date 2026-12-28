// The status card's one-line verdict (web/verdict.js) and what it must never do: say
// something greener than a message under it, or lose a message.
import { assertEquals } from 'jsr:@std/assert';
import { WEB, assert } from './_util.js';

const read = (f) => Deno.readTextFile(new URL(f, WEB));
const { verdictOf, stop, check, now } = await import(`${WEB}verdict.js`);
const placed = { placed: true };

Deno.test('the worst message sets the verdict, whatever order they come in', () => {
  assertEquals(verdictOf(['a', check('b'), stop('c')], placed).level, 'stop');
  assertEquals(verdictOf([stop('c'), check('b')], placed).level, 'stop');
  assertEquals(verdictOf(['a', check('b')], placed).level, 'check');
  assertEquals(verdictOf(['a', now('b')], placed).level, 'placed');
  assertEquals(verdictOf([], { clear: true }).level, 'clear');
});

Deno.test('nothing built and nothing wrong: no verdict, but an instruction still shows', () => {
  assertEquals(verdictOf([now('Click two points')], {}), { level: '', say: ['Click two points'], more: [] });
  assertEquals(verdictOf([]).level, '');
});

Deno.test('every message behind the verdict is in view, the rest folded with the higher rank first', () => {
  assertEquals(verdictOf(['x', check('b'), stop('c'), now('n'), stop('d')], placed),
    { level: 'stop', say: ['c', 'n', 'd'], more: ['b', 'x'] });
});

Deno.test('no message is lost, and empty ones are not counted', () => {
  const notes = ['x', '', null, check('b'), stop(''), stop('c'), now('n')];
  const v = verdictOf(notes, placed);
  assertEquals([...v.say, ...v.more].sort(), ['b', 'c', 'n', 'x']);
  assertEquals(verdictOf([stop('')], placed).level, 'placed');
});

Deno.test('a midair start with no wall under it is never under a green verdict', () => {
  assertEquals(verdictOf([], { placed: true, midair: true }).level, 'check');
  assertEquals(verdictOf([], { clear: true, midair: true }).level, 'check');
  assertEquals(verdictOf([stop('c')], { placed: true, midair: true }).level, 'stop');
});

Deno.test('the grams and the verdict come before anything that can grow', async () => {
  const html = await read('index.html');
  const card = html.slice(html.indexOf('<aside id="status"'));
  const at = (id) => { const i = card.indexOf(`id="${id}"`); assert(i > 0, `${id} is gone`); return i; };
  const order = ['r-grams', 'verdict', 's-fin-note', 'fin-actions', 'island-warn', 'notes-btn', 'notes', 's-fin-more', 'over-warn'];
  order.map(at).reduce((a, b, i) => { assert(b > a, `${order[i]} is out of order`); return b; });
  assert(at('s-big-note') < at('notes'), 'too big to print must not be folded away');
  // each note other modules write is counted (data-note), or the "3 more notes" is wrong
  for (const id of ['s-import-note', 's-flat-note', 's-sway-note', 'over-warn']) {
    assert(new RegExp(`id="${id}"[^>]*data-note`).test(card), `${id} isn't counted`);
  }
});
