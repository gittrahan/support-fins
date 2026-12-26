// The bar menus stay on screen (web/ui/menuplace.js): Export, Calibrate and Plugins hang
// from their button's right edge, and slide right where that runs off the window.
import { assert, assertEquals } from 'jsr:@std/assert';
import { keepOnScreen } from '../web/ui/menuplace.js';

// a 380 px menu whose button's right edge is `at`; style.right moves it as CSS does
const menuAt = (at) => {
  const m = { hidden: false, at, style: { right: '' },
    getBoundingClientRect: () => ({ left: m.at - 380 - (parseFloat(m.style.right) || 0) }) };
  return m;
};

Deno.test('menu place: slid right to 8 px where it runs off the left, untouched where it fits', () => {
  const off = menuAt(293), fits = menuAt(900);
  keepOnScreen(off)(); keepOnScreen(fits)();
  assertEquals(off.getBoundingClientRect().left, 8);
  assertEquals(fits.style.right, '');
});

Deno.test('menu place: a resize places an open menu again, and leaves a closed one', () => {
  const open = menuAt(293), closed = menuAt(293);
  keepOnScreen(open)(); keepOnScreen(closed);
  closed.hidden = true;
  open.at = 900;
  dispatchEvent(new Event('resize'));
  assertEquals([open.style.right, closed.style.right], ['', '']);
  open.at = 350;
  dispatchEvent(new Event('resize'));
  assertEquals(open.getBoundingClientRect().left, 8);
  assertEquals(closed.style.right, '');
});

Deno.test('menu place: Export, Calibrate and Plugins place themselves on opening', async () => {
  for (const f of ['export', 'calibrate', 'plugins']) {
    const src = await Deno.readTextFile(new URL(`../web/ui/${f}.js`, import.meta.url));
    assert(/const place = keepOnScreen\((menu|panel)\);/.test(src), `${f}.js has no place()`);
    assert(/if \(open\) \{[\s\S]*?\n {4}place\(\);/.test(src), `${f}.js opens without placing the menu`);
  }
});
