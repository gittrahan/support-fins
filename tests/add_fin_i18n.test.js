// "+ Add a fin" sits in one row with "Remove fins" (GitHub #531: a user who removed
// fins never found the add button stacked above them). Its two labels are translated in
// every locale, the old "walls by hand" keys are gone, and the button lives in the
// Remove fins row so the pair can't drift apart again.
import { assert } from 'jsr:@std/assert';

const read = (f) => Deno.readTextFile(new URL(`../${f}`, import.meta.url));

Deno.test('add-a-fin labels: in the source, and translated in every locale', async () => {
  const settings = await read('web/ui/settings.js');
  for (const key of ['+ Add a fin', 'Done adding fins']) {
    assert(settings.includes(`t('${key}')`), `web/ui/settings.js no longer says: ${key}`);
    for (const lang of ['de', 'nl', 'pt', 'zh', 'ar']) {
      const dict = (await import(`../web/i18n/${lang}.js`)).default;
      assert(dict[key] && dict[key] !== key, `${lang}: missing ${key}`);
      assert(!('+ Add walls by hand' in dict) && !('Done adding walls' in dict), `${lang}: stale walls-by-hand key`);
    }
  }
});

Deno.test('add-a-fin button shares the Remove fins row', async () => {
  const html = await read('web/index.html');
  const row = html.slice(html.indexOf('id="remove-fins-controls"'));
  const end = row.indexOf('</div>');
  const add = row.indexOf('id="augment-toggle"'), remove = row.indexOf('id="remove-fins-toggle"');
  assert(add > 0 && add < end, 'augment-toggle is not in the Remove fins row');
  assert(remove > add && remove < end, 'Remove fins should follow Add a fin in the same row');
});
