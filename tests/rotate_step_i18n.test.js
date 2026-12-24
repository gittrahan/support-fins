// The Rotate popover turns the part by X / Y / Z angles, in steps of 1, 5 or 45 degrees:
// the code, the buttons and every locale agree.
import { assert } from 'jsr:@std/assert';

const KEYS = [
  'Turn the part: X, Y and Z in degrees, Reset, Lay a face flat and the rotate rings.',
  'The rotate rings around the part. Off hides them; the X, Y and Z angles, Reset and Lay a face flat still turn the part.',
];
const read = (f) => Deno.readTextFile(new URL(`../web/${f}`, import.meta.url));

Deno.test('rotate step: the buttons offer the steps the code takes', async () => {
  const [, steps] = (await read('ui/rotatefields.js')).match(/const STEPS = \[([\d, ]+)\]/);
  const offered = [...(await read('index.html')).matchAll(/data-step="(\d+)"/g)].map((m) => m[1]);
  assert(offered.join(', ') === steps, `buttons ${offered}, code ${steps}`);
});

Deno.test('rotate step: the angles and Reset are in the Rotate popover', async () => {
  const html = await read('index.html');
  const pop = html.slice(html.indexOf('id="rotate-pop"'), html.indexOf('id="drag-angle"'));
  for (const id of ['pose-x', 'pose-y', 'pose-z', 'rot-reset']) assert(pop.includes(`id="${id}"`), id);
});

Deno.test('rotate step i18n: on the page and in every locale', async () => {
  const html = await read('index.html');
  for (const key of KEYS) assert(html.includes(key), `web/index.html no longer says: ${key}`);
  for (const lang of ['de', 'nl', 'pt', 'zh', 'ar']) {
    const { default: dict } = await import(`../web/i18n/${lang}.js`);
    for (const key of KEYS) assert(dict[key] && dict[key] !== key, `${lang} is missing: ${key}`);
  }
});
