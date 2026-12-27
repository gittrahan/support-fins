export const SUPPORTED_LANGS = {
  en: 'English',
  de: 'Deutsch',
  pt: 'Português',
  ar: 'العربية',
  nl: 'Dutch',
  zh: '简体中文'
};

const STORAGE_KEY = 'support_fins_lang';

function getStoredLang() {
  try { return localStorage.getItem(STORAGE_KEY); } catch { return null; }
}

function setStoredLang(lang) {
  try { localStorage.setItem(STORAGE_KEY, lang); } catch {}
}

// No language picker on the site yet, and the German is still partial, so every
// visitor gets English. Testers opt in with ?lang=de (remembered; ?lang=en resets).
// Browser-language detection comes back with the picker.
function initialLang() {
  try {
    const q = new URLSearchParams(location.search).get('lang')?.trim().toLowerCase().slice(0, 2);
    if (q && SUPPORTED_LANGS[q]) setStoredLang(q);
  } catch {}
  return getStoredLang() || 'en';
}

export let currentLang = initialLang();

if (!SUPPORTED_LANGS[currentLang]) currentLang = 'en';
if (typeof document !== 'undefined' && document.documentElement) {
  document.documentElement.lang = currentLang;
}

export const norm = (s) => (s || '')
  .replace(/[“”"]/g, '"')
  .replace(/[‘’']/g, "'")
  .replace(/[—–—–]/g, '-')
  .replace(/ /g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

const normalized = (dict) => Object.fromEntries(Object.entries(dict).map(([k, v]) => [norm(k), v]));

/** Said when a language's file doesn't arrive, so it can't come from that file. */
export const LOAD_FAILED = {
  de: 'Die deutsche Übersetzung konnte nicht geladen werden, daher ist die Seite auf Englisch. Zum erneuten Versuch neu laden.',
  nl: 'De Nederlandse vertaling kon niet worden geladen, dus de pagina is in het Engels. Laad opnieuw om het nog eens te proberen.',
  pt: 'Não foi possível carregar a tradução em português, por isso a página está em inglês. Recarregue para tentar novamente.',
  zh: '中文翻译加载失败，页面显示为英文。刷新页面可重试。',
  ar: 'تعذّر تحميل الترجمة العربية، لذا تظهر الصفحة بالإنجليزية. أعد تحميل الصفحة للمحاولة مرة أخرى.',
};
/** The last failure's message, for a listener that starts after it. */
export let loadFailure = null;

const DICTIONARIES = {};
const pendingLoads = new Map();

async function loadDictionary(lang) {
  if (lang === 'en' || !SUPPORTED_LANGS[lang]) return null;
  if (DICTIONARIES[lang]) return DICTIONARIES[lang];
  if (!pendingLoads.has(lang)) {
    const p = import(`../i18n/${lang}.js`)
      .then((mod) => {
        const dict = normalized(mod.default || {});
        DICTIONARIES[lang] = dict;
        return dict;
      })
      .catch((err) => {
        console.warn(`translation "${lang}" failed to load`, err);
        loadFailure = LOAD_FAILED[lang];
        if (typeof window !== 'undefined' && typeof CustomEvent !== 'undefined') {
          window.dispatchEvent(new CustomEvent('languagefail', { detail: { message: loadFailure } }));
        }
        return null;
      })
      .finally(() => pendingLoads.delete(lang));
    pendingLoads.set(lang, p);
  }
  return pendingLoads.get(lang);
}

if (currentLang !== 'en') {
  const bootLang = currentLang;
  loadDictionary(bootLang).then(() => {
    if (currentLang !== bootLang) return;
    if (typeof document !== 'undefined' && document.querySelectorAll) updateDomTranslations();
    if (typeof window !== 'undefined' && typeof CustomEvent !== 'undefined') {
      window.dispatchEvent(new CustomEvent('languagechange', { detail: { lang: currentLang } }));
    }
  });
}

const pluralCache = new Map();
function getPluralRule(lang, n) {
  let pr = pluralCache.get(lang);
  if (!pr) {
    pr = new Intl.PluralRules(lang);
    pluralCache.set(lang, pr);
  }
  return pr.select(n);
}

export function t(key, params = {}) {
  if (!key) return '';
  const cleanKey = norm(key);
  const dict = DICTIONARIES[currentLang];
  let val = dict?.[cleanKey] ?? dict?.[key];
  if (!val) {
    if (cleanKey.endsWith('.')) {
      val = dict?.[cleanKey.slice(0, -1).trim()];
    } else {
      val = dict?.[cleanKey + '.'];
    }
  }

  if (params.n !== undefined && typeof val === 'object' && val !== null) {
    const rule = getPluralRule(currentLang, params.n);
    val = val[rule] || val.other || val.one || cleanKey;
  }

  let text = (typeof val === 'string' ? val : key);
  for (const [k, v] of Object.entries(params)) {
    text = text.replace(new RegExp(`{${k}}`, 'g'), v);
  }
  return text;
}

/** Why something couldn't be built, in the page's language (`why` and `params`: refused.js). */
export const whyText = (r) => t(r.why ?? r.reason, r.params);

export function tn(singular, plural, n, params = {}) {
  const allParams = { n, ...params };
  if (currentLang === 'en') {
    const rule = getPluralRule('en', n);
    return t(rule === 'one' ? singular : plural, allParams);
  }
  const dict = DICTIONARIES[currentLang];
  const entry = dict?.[norm(plural)] || dict?.[norm(singular)];
  if (typeof entry === 'object' && entry !== null) {
    const rule = getPluralRule(currentLang, n);
    const form = entry[rule] || entry.other || entry.one;
    if (form) {
      let res = form;
      for (const [k, v] of Object.entries(allParams)) {
        res = res.replace(new RegExp(`{${k}}`, 'g'), v);
      }
      return res;
    }
  }
  const rule = getPluralRule('en', n);
  return t(rule === 'one' ? singular : plural, allParams);
}

export async function setLanguage(lang) {
  if (!SUPPORTED_LANGS[lang]) return;
  currentLang = lang;
  setStoredLang(lang);
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.lang = lang;
  }
  if (lang !== 'en') {
    await loadDictionary(lang);
    if (currentLang !== lang) return;
  }
  if (typeof document !== 'undefined' && document.querySelectorAll) updateDomTranslations();
  if (typeof window !== 'undefined' && typeof CustomEvent !== 'undefined') {
    window.dispatchEvent(new CustomEvent('languagechange', { detail: { lang } }));
  }
}

export function updateDomTranslations() {
  if (typeof document === 'undefined' || !document.querySelectorAll) return;
  document.querySelectorAll('[data-i18n]').forEach((node) => {
    const explicit = node.getAttribute('data-i18n');
    const orig = (node.dataset.origText ??= node.textContent.trim());
    const key = (explicit && explicit !== 'true' && explicit !== '') ? explicit : orig;
    if (currentLang === 'en') {
      node.textContent = node.dataset.origText;
      if (node.tagName === 'OPTION') node.label = node.dataset.origText;
    } else {
      const tr = t(key);
      if (tr && tr !== key) {
        node.textContent = tr;
        if (node.tagName === 'OPTION') node.label = tr;
      } else {
        node.textContent = node.dataset.origText;
        if (node.tagName === 'OPTION') node.label = node.dataset.origText;
      }
    }
  });

  document.querySelectorAll('[data-i18n-html]').forEach((node) => {
    const explicit = node.getAttribute('data-i18n-html');
    const orig = (node.dataset.origHtml ??= node.innerHTML.trim());
    const key = (explicit && explicit !== 'true' && explicit !== '') ? explicit : orig;
    if (currentLang === 'en') {
      node.innerHTML = node.dataset.origHtml;
    } else {
      const tr = t(key);
      if (tr && tr !== key) node.innerHTML = tr;
      else node.innerHTML = node.dataset.origHtml;
    }
  });

  document.querySelectorAll('[data-i18n-title]').forEach((node) => {
    const explicit = node.getAttribute('data-i18n-title');
    const orig = (node.dataset.origTitle ??= (node.getAttribute('title') || '').trim());
    if (!orig) return;
    const key = (explicit && explicit !== 'true' && explicit !== '') ? explicit : orig;
    if (currentLang === 'en') {
      node.setAttribute('title', node.dataset.origTitle);
    } else {
      const tr = t(key);
      if (tr && tr !== key) node.setAttribute('title', tr);
      else node.setAttribute('title', node.dataset.origTitle);
    }
  });

  document.querySelectorAll('[data-i18n-placeholder]').forEach((node) => {
    const orig = (node.dataset.origPlaceholder ??= node.getAttribute('placeholder') || '');
    const tr = currentLang === 'en' ? orig : t(orig);
    node.setAttribute('placeholder', tr || orig);
    node.setAttribute('aria-label', tr || orig);
  });

  // A screen reader's name for a control. The label in the markup is the key.
  document.querySelectorAll('[data-i18n-aria]').forEach((node) => {
    const orig = (node.dataset.origAria ??= node.getAttribute('aria-label') || '');
    node.setAttribute('aria-label', currentLang === 'en' ? orig : t(orig));
  });

  document.querySelectorAll('select').forEach((sel) => {
    const val = sel.value;
    sel.value = val;
  });
}
