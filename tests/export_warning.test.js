// An export that needs a second look says so where the user is looking. The line used
// to sit in the page flow behind the fixed 3D view: shown, and never seen.
import { assert } from './_util.js';

const html = await Deno.readTextFile(new URL('../web/index.html', import.meta.url));

Deno.test('export warning: shown in the "Next in your slicer" card, before its steps', () => {
  const at = (id) => {
    const i = html.indexOf(`id="${id}"`);
    assert(i >= 0 && html.indexOf(`id="${id}"`, i + 1) < 0, `one #${id}`);
    return i;
  };
  const card = at('export-handoff'), warning = at('export-warning');
  assert(card < at('handoff-close') && at('handoff-close') < warning && warning < at('handoff-list'), 'inside the card, under its title');
  assert(/<p id="export-warning"[^>]*role="alert"[^>]*hidden/.test(html), 'an alert, hidden until there is something to say');
});
