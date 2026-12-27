/**
 * Why a wall, gusset or brace couldn't be built, when the reason carries numbers. Pure.
 *
 * `why` is the English text with its numbers as {placeholders}, `params` those numbers:
 * the page translates `why` (ui/i18n.js whyText). `reason` is the finished English, for
 * everything that reads or prints a reason as it is.
 */
export function refused(why, params) {
  return { ok: false, ...because(why, params) };
}

/** The same without the verdict: { reason, why, params }. */
export function because(why, params) {
  return { reason: why.replace(/{(\w+)}/g, (_, k) => String(params[k])), why, params };
}
