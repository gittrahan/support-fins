// Every string the page passes to its translation lookup (web/ui/i18n.js), read off the
// source: t() and tn() calls, the lists and engine reasons handed to t() by name, and
// index.html's data-i18n* markup. Used by i18n_all.test.js.
import { clearNote } from '../web/clearnote.js';

const WEB = new URL('../web/', import.meta.url);

/** String literals in the expression `src` from `i` to its closing bracket (or `;`), by argument:
 *  each a run of literals joined by +. A run joined to something else is dropped (no key
 *  can be read off it), as is one that is compared (`v === 'auto'`) or a property key.
 *  `templates`: the ones with ${values} built in, which no dictionary can hold. */
function readArgs(src, i, stopAtComma = false) {
  const args = [[]], templates = [];
  let depth = 0, run = null, open = true;     // open: a literal here would start a run
  const end = () => { if (run?.ok) args.at(-1).push(run.s); run = null; };
  for (; i < src.length; i++) {
    const c = src[i];
    if (/\s/.test(c)) continue;
    if (c === '/' && src[i + 1] === '/') { i = src.indexOf('\n', i); continue; }
    if (c === '/' && src[i + 1] === '*') { i = src.indexOf('*/', i) + 1; continue; }
    if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      while (src[j] !== c) j += src[j] === '\\' ? 2 : 1;
      const lit = src.slice(i, j + 1), plain = c !== '`' || !lit.includes('${');
      const s = plain ? (0, eval)(lit) : '';
      if (!plain && open) templates.push(lit);
      if (run?.plus) { run.s += s; run.ok &&= plain; run.plus = false; } else { end(); run = { s, ok: plain && open, plus: false }; }
      i = j; open = false;
      continue;
    }
    if (c === '+' && run && !run.plus) { run.plus = true; continue; }
    if (run?.plus) { run.ok = false; run.plus = false; }      // 'text' + variable
    if (c === '=' && src[i + 1] === '=' || c === '!' && src[i + 1] === '=') { if (run) run.ok = false; end(); while (src[i + 1] === '=') i++; open = false; continue; }
    if (c === '(' || c === '[' || c === '{') { end(); depth++; open = c === '('; continue; }
    if (c === ')' || c === ']' || c === '}') { end(); if (depth-- === 0) return { args, i, templates }; open = false; continue; }
    if (c === ';' && depth === 0) { end(); return { args, i, templates }; }
    if (c === ',' && depth === 0) { end(); if (stopAtComma) return { args, i, templates }; args.push([]); open = true; continue; }
    end();
    open = '?:|&'.includes(c);
    if (c === '+') open = false;                               // variable + 'text'
  }
  return { args, i, templates };
}

const line = (src, i) => src.slice(0, i).split('\n').length;

// Fields and constants whose text reaches t() through a variable.
const FIELDS = {
  'ui/calibrate.js': 'name|sets|note|how',
  'ui/plugins.js': 'name|needs|note|install|linkText',
  'ui/viewpresets.js': 'label|hint',
  'ui/navpresets.js': 'label|hint',
  'ui/viewcube.js': 'label',
  'orient.js': 'text',             // the load's verdict (ui/strength.js)
};
const CONSTS = { 'ui/settings.js': ['COVER_TIP_FULL', 'PIN_SPACING_TIP', 'MODE_NOTES'], 'ui/strength.js': ['STRONGEST_NOTE'], 'ui/plugins.js': ['COMPUTERS'],
  'ui/projectnudge.js': ['FIELDS'] };
// Why a wall, gusset or brace couldn't be built: said as `couldn’t place that wall: {reason}`.
const REASONS = ['draw.js', 'gusset.js', 'sway.js'];
// Errors said as they are thrown.
const THROWN = ['prop/anchors.js'];

function* jsFiles(dir) {
  for (const e of Deno.readDirSync(dir)) {
    if (e.isDirectory) { if (!['vendor', 'i18n', 'dev-models'].includes(e.name)) yield* jsFiles(new URL(`${e.name}/`, dir)); }
    else if (e.isFile && e.name.endsWith('.js')) yield new URL(e.name, dir);
  }
}

/** Runs of literals in the value starting at `i`: `'a' + 'b'`, `x ? 'a' : 'b'`. */
const valueAt = (src, i) => readArgs(src, i, true).args[0];

const inComment = (src, i) => /^\s*\/?\*|(^|\s)\/\//.test(src.slice(src.lastIndexOf('\n', i) + 1, i));

function fromScripts(add, unreadable) {
  for (const url of jsFiles(WEB)) {
    const file = url.pathname.slice(WEB.pathname.length), src = Deno.readTextFileSync(url);
    if (file === 'ui/i18n.js') continue;
    for (const m of src.matchAll(/(?<![\w$.]|function )(tn?)\(/g)) {
      if (inComment(src, m.index)) continue;
      const first = readArgs(src, m.index + m[0].length, true), { args } = first;
      const where = `${file}:${line(src, m.index)}`;
      for (const s of first.templates) unreadable.push(`${file}  ${s}`);
      if (m[1] === 'tn') {
        const [plural] = readArgs(src, first.i + 1, true).args[0];
        if (args[0][0] && plural) add(args[0][0], where, plural);
        else unreadable.push(`${file}  ${src.slice(m.index, m.index + 60)}`);
      }
      else for (const s of args[0]) add(s, where);
    }
    if (FIELDS[file]) for (const m of src.matchAll(new RegExp(`\\b(?:${FIELDS[file]}): *(?=['"\`])`, 'g'))) {
      for (const s of valueAt(src, m.index + m[0].length)) add(s, `${file}:${line(src, m.index)}`);
    }
    for (const c of CONSTS[file] ?? []) {
      const i = src.indexOf(`const ${c} = `);
      if (i < 0) throw new Error(`${file} has no ${c}: update tests/_i18n_strings.js`);
      const j = src.indexOf(';\n', i), body = src.slice(i, j), where = `${file}:${line(src, i)}`;
      if (c === 'COMPUTERS') for (const m of body.matchAll(/\['[\w-]+', *'([^']+)'/g)) add(m[1], where);
      else if (c === 'FIELDS') for (const m of body.matchAll(/, *'([^']+)'\]/g)) add(m[1], where);     // its last column
      else if (c === 'MODE_NOTES') for (const m of body.matchAll(/^\s*'?[\w-]+'?: */gm)) for (const s of valueAt(body, m.index + m[0].length)) add(s, where);
      else for (const s of valueAt(src, i + `const ${c} = `.length)) add(s, where);
    }
    if (REASONS.includes(file)) for (const m of src.matchAll(/\b(?:reason|why): *|\b(?:refused|none|because)\((?=\s*['"`])/g)) {
      if (inComment(src, m.index)) continue;
      const { args, templates } = readArgs(src, m.index + m[0].length, true);
      for (const s of templates) unreadable.push(`${file}  ${s}`);
      for (const s of args[0]) add(s, `${file}:${line(src, m.index)}`);
    }
    if (THROWN.includes(file)) for (const m of src.matchAll(/throw new \w+\(/g)) {
      for (const s of valueAt(src, m.index + m[0].length)) add(s, `${file}:${line(src, m.index)}`);
    }
  }
}

const ENT = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' };
const decode = (s) => s.replace(/&(?:amp|lt|gt|quot|#39|nbsp);/g, (e) => ENT[e]);

/** Every tag of index.html: `attr(name)` (null when it isn't there), and `inner()`. */
function* tags() {
  const html = Deno.readTextFileSync(new URL('index.html', WEB)).replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, ' '));
  for (const m of html.matchAll(/<([a-z][\w-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g)) {
    const attr = (n) => { const a = m[2].match(new RegExp(`(?:^|\\s)${n}(?:="([^"]*)")?(?=[\\s/]|$)`)); return a && decode(a[1] ?? ''); };
    const where = `index.html:${line(html, m.index)}`;
    const inner = () => html.slice(m.index + m[0].length, html.indexOf(`</${m[1]}>`, m.index)).trim();
    yield { attr, inner, where };
  }
}

function fromPage(add) {
  for (const { attr, inner, where } of tags()) {
    const text = attr('data-i18n'), rich = attr('data-i18n-html'), title = attr('data-i18n-title');
    if (text !== null) add(text || decode(inner()), where);
    if (rich !== null) add(rich || inner(), where);
    if (title !== null && attr('title')) add(title || attr('title'), where);
    if (attr('data-i18n-placeholder') !== null) add(attr('placeholder'), where);
    if (attr('data-i18n-aria') !== null) add(attr('aria-label'), where);
  }
}

const WORDS = /\p{L}{2}/u;

/** `src` with its t() and tn() calls blanked. */
function withoutT(src) {
  for (let m; (m = /(?<![\w$.])tn?\(/.exec(src));) src = src.slice(0, m.index) + src.slice(readArgs(src, m.index + m[0].length).i + 1);
  return src;
}

/** Does this expression say words of its own? A t() call's don't count, nor a compared string's. */
const saysWords = (expr) => (withoutT(expr).replace(/[!=]==?\s*(?:'[^']*'|"[^"]*")/g, '').match(/'[^']*'|"[^"]*"|`[^`]*`/g) ?? [])
  .some((s) => (s[0] === '`' ? templateSays(s.slice(1, -1)) : WORDS.test(s)));
/** The same for a template's text: outside its ${values}, or in one of them. */
const templateSays = (s) => WORDS.test(s.replace(/\$\{[^}]*}/g, '')) || [...s.matchAll(/\$\{([^}]*)}/g)].some((m) => saysWords(m[1]));

/** The aria-labels a script sets to words of its own, not through t(): [the expression, its index]. */
export function* bareLabels(src) {
  for (const m of src.matchAll(/setAttribute\(\s*['"]aria-label['"]\s*,|\.ariaLabel\s*=(?!=)/g)) {
    const i = m.index + m[0].length, expr = src.slice(i, readArgs(src, i, true).i).trim();
    if (saysWords(expr)) yield [expr, m.index];
  }
  for (const m of src.matchAll(/aria-label=(?:"([^"]*)"|'((?:[^'$]|\$\{[^}]*}|\$)*)')/g)) if (templateSays(m[1] ?? m[2])) yield [m[1] ?? m[2], m.index];
}

/** The aria-labels that stay English in every language: [{ label, where }]. */
export function untranslatedLabels() {
  const out = [];
  for (const { attr, where } of tags()) {
    const label = attr('aria-label');
    // the search box takes its placeholder's text as its label (ui/i18n.js)
    if (WORDS.test(label ?? '') && attr('data-i18n-aria') === null && attr('data-i18n-placeholder') === null) out.push({ label, where });
  }
  for (const url of jsFiles(WEB)) {
    const src = Deno.readTextFileSync(url), file = url.pathname.slice(WEB.pathname.length);
    if (file === 'ui/i18n.js') continue;
    for (const [label, i] of bareLabels(src)) if (!inComment(src, i)) out.push({ label, where: `${file}:${line(src, i)}` });
  }
  return out;
}

/** { strings: [{ key, plural, where }], unreadable }: `plural` set for a tn() pair, one
 *  entry per key; `unreadable`, the messages with ${values} built in. */
export function pageStrings() {
  const seen = new Map(), unreadable = [];
  const add = (key, where, plural = null) => {
    if (!WORDS.test(key ?? '')) return;                        // '', '×', '°'
    const id = `${key} ${plural ?? ''}`;
    if (!seen.has(id)) seen.set(id, { key, plural, where });
  };
  fromScripts(add, unreadable);
  fromPage(add);
  for (const bedArea of [0, 1e3]) for (const dropped of [0, 1]) for (const fins of [0, 1]) {
    for (const k of clearNote({ bedArea, dropped, fins }).keys) add(k, 'clearnote.js');
  }
  return { strings: [...seen.values()], unreadable };
}
