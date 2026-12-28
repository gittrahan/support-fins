/**
 * Messages as sentences: each starts with a capital and ends with one full stop, however
 * it was written (an engine's reason has neither, a full message has both). Pure.
 */
export function sentences(list, lang = 'en') {
  return list.filter(Boolean).map((m) => sentence(m, lang)).join(lang === 'zh' ? '' : ' ');
}

/** One of them, for a list. */
export function sentence(m, lang = 'en') {
  const s = m.trim().replace(/^\p{Ll}/u, (c) => c.toLocaleUpperCase(lang));
  if (/(\.\.\.|[…!?！？؟])$/u.test(s)) return s;
  return s.replace(/[.。]$/, '') + (lang === 'zh' ? '。' : '.');
}
