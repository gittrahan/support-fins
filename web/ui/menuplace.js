/**
 * A bar menu hangs from its button's right edge. Where the bar wraps with that button
 * near the start of a row, a wide menu runs off the left of the window: slide it back on.
 */
const EDGE = 8;      // px kept clear at the window's left

/** Returns the function to call each time `menu` opens; a resize or a phone turning
 *  while it is open places it again. */
export function keepOnScreen(menu) {
  const place = () => {
    menu.style.right = '';
    const { left } = menu.getBoundingClientRect();
    if (left < EDGE) menu.style.right = `${left - EDGE}px`;
  };
  addEventListener('resize', () => { if (!menu.hidden) place(); });
  return place;
}
