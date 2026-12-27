/**
 * Messages as sentences: each starts with a capital and ends with one full stop, however
 * it was written (an engine's reason has neither, a full message has both). Pure.
 */
export function sentences(list, lang = 'en') {
  const zh = lang === 'zh';
  return list.filter(Boolean).map((m) => {
    const s = m.trim().replace(/^\p{Ll}/u, (c) => c.toLocaleUpperCase(lang));
    if (/(\.\.\.|[…!?！？؟])$/u.test(s)) return s;
    return s.replace(/[.。]$/, '') + (zh ? '。' : '.');
  }).join(zh ? '' : ' ');
}
