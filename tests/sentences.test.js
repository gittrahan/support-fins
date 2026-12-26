// The panel's notes read as sentences however each was written (web/ui/sentences.js).
// They were joined with ". ", so one with its own full stop ended "print settings..".
import { assertEquals } from 'jsr:@std/assert';
import { WEB, assert } from './_util.js';
import { pageStrings } from './_i18n_strings.js';

const { sentences } = await import(`${WEB}ui/sentences.js`);

Deno.test('one full stop and a capital, with or without its own', () => {
  assertEquals(sentences(['check the print settings.', 'this part balances on one point']),
    'Check the print settings. This part balances on one point.');
  assertEquals(sentences([]), '');
  assertEquals(sentences([null, '', 'a']), 'A.');
});

Deno.test('what already closes a sentence stays; numbers, quotes and names are not touched', () => {
  assertEquals(sentences(['Checking support sections…', 'inches or metres?', 'wait...']), 'Checking support sections… Inches or metres? Wait...');
  assertEquals(sentences(['12 mm² of overhang (0.2mm)', '3MF exports tines']), '12 mm² of overhang (0.2mm). 3MF exports tines.');
});

Deno.test('Chinese and Arabic', () => {
  assertEquals(sentences(['请检查切片预览。', '倾斜零件', '生成易拆墙.'], 'zh'), '请检查切片预览。倾斜零件。生成易拆墙。');
  assertEquals(sentences(['دوّر القطعة', 'جرّب التدوير.'], 'ar'), 'دوّر القطعة. جرّب التدوير.');
});

Deno.test('every string of the readout, in every language, ends once', async () => {
  const said = pageStrings().strings.filter((s) => s.where.startsWith('ui/readout.js'));
  assert(said.length > 80, `only ${said.length} found`);
  for (const lang of ['en', 'de', 'nl', 'pt', 'zh', 'ar']) {
    const dict = lang === 'en' ? {} : (await import(`${WEB}i18n/${lang}.js`)).default;
    for (const { key, plural } of said) {
      const v = dict[plural] ?? dict[key] ?? key;
      for (const m of typeof v === 'string' ? [v] : Object.values(v)) {
        const s = sentences([m], lang);
        assert(!/[.。]{2}$|[…!?？][.。]$/u.test(s.replace(/\.\.\.$/, '…')) && /[.。…!?！？؟]$/u.test(s), `${lang}: ${s}`);
      }
    }
  }
});
