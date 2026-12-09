// The mods page and the mod pages show a mod's name and description in the
// language chosen here. The choice starts from the browser language, falls
// back to English, and is kept in localStorage after the player changes it.
(function () {
  const LANGUAGES = [
    ['en', 'English'],
    ['fr', 'Français'],
    ['it', 'Italiano'],
    ['de', 'Deutsch'],
    ['es', 'Español'],
    ['pt', 'Português (Brasil)'],
    ['zh', '中文'],
    ['ja', '日本語'],
    ['ko', '한국어'],
  ];
  const CODES = new Set(LANGUAGES.map(([code]) => code));
  const STORAGE_KEY = 'toastModLanguage';

  const normalize = (value) => {
    const tag = String(value || '').toLowerCase();
    if (tag.startsWith('pt')) return 'pt';
    if (tag.startsWith('zh')) return 'zh';
    return tag.split('-')[0];
  };

  const stored = () => {
    try {
      return normalize(localStorage.getItem(STORAGE_KEY));
    } catch {
      return '';
    }
  };

  const browserLanguage = () => {
    const tags = Array.isArray(navigator.languages) && navigator.languages.length
      ? navigator.languages
      : [navigator.language];
    for (const tag of tags) {
      const code = normalize(tag);
      if (CODES.has(code)) return code;
    }
    return 'en';
  };

  const wanted = new URLSearchParams(location.search).get('lang');
  let current = CODES.has(normalize(wanted))
    ? normalize(wanted)
    : CODES.has(stored())
      ? stored()
      : browserLanguage();

  // The page script reads this before it draws the cards.
  window.modLanguage = current;
  document.documentElement.lang = current;

  const base = (() => {
    const styles = document.querySelector('link[rel="stylesheet"]');
    return styles ? styles.getAttribute('href').replace(/styles\.css.*$/, '') : '';
  })();

  let main = null;
  let catalogue = null;

  function applyDetail() {
    if (!main || !catalogue) return;
    const mod = catalogue.find((item) => item.id === main.dataset.modId);
    if (!mod) return;
    const text = mod.languages?.[current] || { name: mod.name, description: mod.description };
    const nameNode = main.querySelector('[data-mod-name]');
    if (nameNode) nameNode.textContent = text.name;
    const description = main.querySelector('.mod-desc');
    if (description) {
      description.textContent = text.description;
      description.title = text.description;
    }
    document.title = `${text.name} for Toast Flipper`;
    const meta = document.querySelector('meta[name="description"]');
    if (meta) meta.setAttribute('content', text.description);
  }

  function setLanguage(code, save) {
    current = CODES.has(code) ? code : 'en';
    window.modLanguage = current;
    document.documentElement.lang = current;
    if (save) {
      try {
        localStorage.setItem(STORAGE_KEY, current);
      } catch {
        // A browser with storage turned off still gets the choice for this page.
      }
    }
    const select = document.querySelector('.mod-lang select');
    if (select) select.value = current;
    document.dispatchEvent(new CustomEvent('mod-language-change', { detail: { code: current } }));
    applyDetail();
  }

  function addPicker() {
    const header = document.querySelector('header .shell');
    if (!header || header.querySelector('.mod-lang')) return;
    const label = document.createElement('label');
    label.className = 'mod-lang';
    label.title = 'Changes the mod name and description.';
    const text = document.createElement('span');
    text.textContent = 'Mod language';
    const select = document.createElement('select');
    select.setAttribute('aria-label', 'Mod language');
    for (const [code, name] of LANGUAGES) {
      const option = document.createElement('option');
      option.value = code;
      option.textContent = name;
      select.append(option);
    }
    select.value = current;
    select.addEventListener('change', () => setLanguage(select.value, true));
    label.append(text, select);
    header.append(label);
  }

  document.addEventListener('DOMContentLoaded', () => {
    main = document.querySelector('main[data-mod-id]');
    addPicker();
    if (wanted && CODES.has(normalize(wanted))) setLanguage(current, true);
    if (!main) return;
    fetch(`${base}assets/data/mods.json`, { cache: 'no-cache' })
      .then((response) => (response.ok ? response.json() : Promise.reject(response.status)))
      .then((data) => {
        catalogue = data;
        applyDetail();
      })
      .catch(() => {
        // The page keeps its English text when the catalogue cannot be read.
      });
  });
})();
