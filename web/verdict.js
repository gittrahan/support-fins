/**
 * The one-line verdict over the status card's messages (ui/verdict.js), and which of
 * them it is about. A message is a plain string, or one ranked by the helpers below.
 *
 *   stop    this build shouldn't be printed as it is
 *   check   it may print, but look at this first
 *   now     an answer to what the user just did: always in view, no part in the verdict
 *   plain   worth knowing; counted, and one tap away
 *
 * The verdict is about the supports, never a promise that the part prints. Pure.
 */
const ranked = (rank) => (text) => ({ text, rank });
export const stop = ranked('stop');
export const check = ranked('check');
export const now = ranked('now');

const textOf = (n) => (typeof n === 'string' ? n : n?.text ?? '');
const rankOf = (n) => n?.rank ?? '';

/**
 * @param notes   the build's messages, in the order they were found
 * @param placed  supports of any kind are on screen
 * @param clear   nothing here needs holding up
 * @param midair  a spot that starts in midair has no wall known to be under it: its own
 *                card says so, and the verdict must not be green above it
 * @returns level  'stop' | 'check' | 'placed' | 'clear' | '' (nothing to judge yet)
 *          say    the messages behind that level, and every `now`, in view
 *          more   the rest, the higher rank first
 */
export function verdictOf(notes, { placed = false, clear = false, midair = false } = {}) {
  const all = notes.filter((n) => textOf(n));
  const has = (rank) => all.some((n) => rankOf(n) === rank);
  const level = has('stop') ? 'stop' : has('check') || midair ? 'check'
    : placed ? 'placed' : clear ? 'clear' : '';
  const said = (n) => rankOf(n) === 'now' || (rankOf(n) !== '' && rankOf(n) === level);
  const rest = all.filter((n) => !said(n));
  return {
    level,
    say: all.filter(said).map(textOf),
    more: [...rest.filter((n) => rankOf(n)), ...rest.filter((n) => !rankOf(n))].map(textOf),
  };
}
