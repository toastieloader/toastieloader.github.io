// The site follows the browser language automatically. There is no selector.
// The mod names, descriptions, About pages and changelogs use the language
// that the browser asks for, and English is the fallback.
(function () {
  const CODES = new Set(['en', 'fr', 'it', 'de', 'es', 'pt', 'zh', 'ja', 'ko']);

  const normalize = (value) => {
    const tag = String(value || '').toLowerCase();
    if (tag.startsWith('pt')) return 'pt';
    if (tag.startsWith('zh')) return 'zh';
    return tag.split('-')[0];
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

  let current = browserLanguage();
  window.modLanguage = current;

  const base = (() => {
    const styles = document.querySelector('link[rel="stylesheet"]');
    return styles ? styles.getAttribute('href').replace(/styles\.css.*$/, '') : '';
  })();

  let main = null;
  let catalogue = null;
  let texts = null;

  function applyDetail() {
    if (!main || !catalogue) return;
    const mod = catalogue.find((item) => item.id === main.dataset.modId);
    if (!mod) return;
    const text = mod.languages?.[current] || { name: mod.name, description: mod.description };

    const nameNode = main.querySelector('[data-mod-name]');
    if (nameNode) {
      nameNode.textContent = text.name;
      nameNode.lang = current;
    }
    const description = main.querySelector('.mod-desc');
    if (description) {
      description.textContent = text.description;
      description.title = text.description;
      description.lang = current;
    }

    const translated = texts?.[mod.id]?.[current];
    if (translated) {
      const about = main.querySelector('.mod-about');
      if (about && translated.about) {
        about.innerHTML = translated.about;
        about.lang = current;
      }
      const changelog = main.querySelector('.mod-changelog');
      if (changelog && translated.changelog) {
        changelog.innerHTML = translated.changelog;
        changelog.lang = current;
      }
    }

    document.title = `${text.name} for Toast Flipper`;
    const meta = document.querySelector('meta[name="description"]');
    if (meta) meta.setAttribute('content', text.description);
  }

  // Kept for testing and for a page that wants to set the language by hand.
  // There is no visible control.
  function applyLanguage(code) {
    current = CODES.has(code) ? code : 'en';
    window.modLanguage = current;
    document.dispatchEvent(new CustomEvent('mod-language-change', { detail: { code: current } }));
    applyDetail();
  }
  window.setSiteLanguage = applyLanguage;

  document.addEventListener('DOMContentLoaded', () => {
    main = document.querySelector('main[data-mod-id]');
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

    fetch(`${base}assets/data/mod-text.json`, { cache: 'no-cache' })
      .then((response) => (response.ok ? response.json() : Promise.reject(response.status)))
      .then((data) => {
        texts = data;
        applyDetail();
      })
      .catch(() => {
        // The About page and changelog stay in English if the text file fails.
      });
  });
})();
