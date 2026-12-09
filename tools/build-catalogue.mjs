/*
 * Builds the whole mod catalogue from the packed mod files themselves.
 *
 * Nothing here is hand written: the name, version, maker, description, about
 * page, changelog and icon all come out of each .tfm, so publishing a new
 * build of a mod is the only step needed.
 *
 * Run from the site folder:
 *   node tools/build-catalogue.mjs ../mods/dist
 */
import { createDecipheriv, createHash, hkdfSync } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TFM_DIR = path.resolve(process.argv[2] || path.join(ROOT, '..', 'mods', 'dist'));
const RELEASE = 'https://github.com/toastieloader/mods/releases/download';
const SITE = 'https://toastieloader.github.io';
// Packed mods are sealed with the loader's key. That key is not kept in this
// public repository, so a rebuild of the catalogue asks for it once:
//
//   TFM_KEY=<64 hex characters> node tools/build-catalogue.mjs ../mods/dist
//
const MAGIC = Buffer.from([0xb7, 0x51, 0x2e, 0xa4, 0x13, 0x6d, 0xc9, 0x03]);
const CONTAINER = 3;
const SALT_BYTES = 16;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const SEAL_BYTES = SALT_BYTES + IV_BYTES + TAG_BYTES;
const PREFIX = MAGIC.length + 4;
const HEADER_INFO = Buffer.from('tfm3:header', 'utf8');
const partInfo = (name) => Buffer.from(`tfm3:part:${name}`, 'utf8');
let cachedKey = null;

function loaderKey() {
  if (cachedKey) return cachedKey;
  const hex = String(process.env.TFM_KEY || '').trim();
  if (!/^[0-9a-f]{64}$/i.test(hex)) {
    throw new Error(
      'Packed mods need the loader key. Set TFM_KEY to the 64-character hex key and run this again.',
    );
  }
  cachedKey = Buffer.from(hex, 'hex');
  return cachedKey;
}

function openBlock(record, info, aad) {
  if (record.length <= SEAL_BYTES) throw new Error('short block');
  const decipher = createDecipheriv(
    'aes-256-gcm',
    Buffer.from(hkdfSync('sha256', loaderKey(), record.subarray(0, SALT_BYTES), info, 32)),
    record.subarray(SALT_BYTES, SALT_BYTES + IV_BYTES),
  );
  decipher.setAAD(aad);
  decipher.setAuthTag(record.subarray(SALT_BYTES + IV_BYTES, SEAL_BYTES));
  return inflateRawSync(Buffer.concat([decipher.update(record.subarray(SEAL_BYTES)), decipher.final()]));
}

// The header is sealed too, so a wrong key fails here before anything else.
function unpack(bytes) {
  const lead = bytes.subarray(0, 4).toString('latin1');
  if (lead === 'TFM1' || lead === 'TFM2') throw new Error('packed for an older Toastie');
  if (bytes.length < PREFIX + SEAL_BYTES || !bytes.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new Error('not a packed mod file');
  }

  const size = bytes.readUInt32BE(MAGIC.length);
  const bodyStart = PREFIX + SEAL_BYTES + size;
  if (size < 1 || bodyStart > bytes.length) throw new Error('packed mod file is damaged');

  const header = JSON.parse(
    openBlock(bytes.subarray(PREFIX, bodyStart), HEADER_INFO, MAGIC).toString('utf8'),
  );
  if (header.v !== CONTAINER) throw new Error(`unsupported container: ${header.v}`);

  const mod = { format: 1, modules: {}, assets: {} };
  for (const entry of header.parts) {
    const name = String(entry.n || '');
    const start = bodyStart + Number(entry.o);
    const end = start + Number(entry.l);
    if (start < bodyStart || end > bytes.length || end <= start) throw new Error('damaged block');
    const plain = openBlock(bytes.subarray(start, end), partInfo(name), partInfo(name));

    if (name === 'meta') Object.assign(mod, JSON.parse(plain.toString('utf8')));
    else if (name.startsWith('module:')) mod.modules[name.slice(7)] = plain.toString('utf8');
    else if (name.startsWith('asset:')) {
      mod.assets[name.slice(6)] = {
        mime: String(entry.m || 'application/octet-stream'),
        base64: plain.toString('base64'),
      };
    }
  }

  return mod;
}

const escapeHtml = (text) =>
  String(text).replace(/[&<>"]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[character]);

function inline(text) {
  return escapeHtml(text)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2">$1</a>');
}

// The About page and the changelog each start with their own title. The page
// already has a heading above the text, so the first title is removed.
const stripFirstHeading = (text) => String(text || '').replace(/^#\s+.*(?:\r?\n)+/, '');

// A small markdown reader for the ABOUT and CHANGELOG files that travel inside
// each mod, so they arrive on the site as real headings, lists and paragraphs.
function markdown(source, { dropTitle = '' } = {}) {
  const lines = String(source || '').split(/\r?\n/);
  const out = [];
  let list = null;
  let paragraph = [];

  const flushParagraph = () => {
    if (!paragraph.length) return;
    out.push(`<p>${inline(paragraph.join(' '))}</p>`);
    paragraph = [];
  };
  const flushList = () => {
    if (!list) return;
    out.push(`<${list.type}>${list.items.map((item) => `<li>${inline(item)}</li>`).join('')}</${list.type}>`);
    list = null;
  };

  let skippedTitle = false;
  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '');
    if (!line.trim()) {
      flushParagraph();
      flushList();
      continue;
    }

    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (heading) {
      flushParagraph();
      flushList();
      if (!skippedTitle && dropTitle && heading[1].length === 1 && heading[2].trim().toLowerCase() === dropTitle.toLowerCase()) {
        skippedTitle = true;
        continue;
      }
      skippedTitle = true;
      const level = Math.min(4, heading[1].length + 1);
      out.push(`<h${level}>${inline(heading[2])}</h${level}>`);
      continue;
    }

    const bullet = /^[-*]\s+(.*)$/.exec(line);
    if (bullet) {
      flushParagraph();
      if (!list || list.type !== 'ul') {
        flushList();
        list = { type: 'ul', items: [] };
      }
      list.items.push(bullet[1].trim());
      continue;
    }

    const ordered = /^\d+[.)]\s+(.*)$/.exec(line);
    if (ordered) {
      flushParagraph();
      if (!list || list.type !== 'ol') {
        flushList();
        list = { type: 'ol', items: [] };
      }
      list.items.push(ordered[1].trim());
      continue;
    }

    // A wrapped line belongs to the item or paragraph above it.
    if (list) {
      list.items[list.items.length - 1] += ` ${line.trim()}`;
    } else {
      paragraph.push(line.trim());
    }
  }

  flushParagraph();
  flushList();
  return out.join('\n');
}

const TAG_ORDER = ['gameplay', 'practice', 'replay', 'overlay', 'analysis', 'theme'];

// Tags are carried inside each mod, written in its @tags header. The order is
// fixed so a card always leads with the same tag for the same mod.
const normalizeTags = (value) => {
  const list = Array.isArray(value) ? value : String(value || '').split(',');
  return [...new Set(list.map((tag) => String(tag).trim().toLowerCase()).filter(Boolean))].sort((a, b) => {
    const left = TAG_ORDER.indexOf(a);
    const right = TAG_ORDER.indexOf(b);
    if (left === -1 && right === -1) return a.localeCompare(b);
    if (left === -1) return 1;
    if (right === -1) return -1;
    return left - right;
  });
};

// Some builds were packed with the placeholder name from the template.
const realAuthor = (value) => {
  const author = String(value || '').trim();
  return !author || /^(you|your name)$/i.test(author) ? 'toastieloader' : author;
};

// Every mod carries lang/<code>.json for the nine game languages. The site
// uses the title and description from each table, so the catalogue can follow
// the browser language without a second copy of the text.
const LANG_CODES = ['en', 'fr', 'it', 'de', 'es', 'pt', 'zh', 'ja', 'ko'];

function readLangTable(assets, code) {
  const asset = assets?.[`lang/${code}.json`];
  if (!asset?.base64) return null;
  try {
    const value = JSON.parse(Buffer.from(asset.base64, 'base64').toString('utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

const modText = {};
const mods = [];
for (const file of readdirSync(TFM_DIR).sort()) {
  if (!file.toLowerCase().endsWith('.tfm')) continue;
  const bytes = readFileSync(path.join(TFM_DIR, file));
  const data = unpack(bytes);
  const id = data.name;
  const languages = {};
  for (const code of LANG_CODES) {
    const table = readLangTable(data.assets, code);
    if (!table) continue;
    const name = String(table['meta.title'] || '').trim();
    const description = String(table['meta.description'] || '').trim();
    if (!name && !description) continue;
    languages[code] = {
      name: name || data.title || data.name,
      description: description || data.description || '',
    };
  }
  const texts = {};
  for (const code of LANG_CODES) {
    const table = readLangTable(data.assets, code);
    if (!table) continue;
    const about = String(table['meta.about'] || '');
    const changelog = String(table['meta.changelog'] || '');
    if (!about && !changelog) continue;
    texts[code] = {
      about: markdown(stripFirstHeading(about)),
      changelog: markdown(stripFirstHeading(changelog)),
    };
  }
  modText[id] = texts;
  mods.push({
    id,
    file,
    packed: bytes,
    name: data.title || data.name,
    author: realAuthor(data.author),
    version: data.version || '1.0.0',
    api: data.api || 1,
    description: data.description || '',
    tags: normalizeTags(data.tags),
    about: data.about || '',
    changelog: data.changelog || '',
    icon: data.icon || '',
    assets: data.assets || {},
    languages,
  });
}

// One icon per mod, taken out of the packed file, so nothing has to be uploaded
// twice and the picture always matches the build.
const ICON_DIR = path.join(ROOT, 'assets', 'mods');
rmSync(ICON_DIR, { recursive: true, force: true });
mkdirSync(ICON_DIR, { recursive: true });

const FALLBACK_ICON = 'assets/toastie-256.png';

for (const mod of mods) {
  const asset = mod.icon && mod.assets[mod.icon];
  let iconPath = FALLBACK_ICON;
  if (asset && asset.base64) {
    const extension = (path.extname(mod.icon) || '.png').toLowerCase();
    const name = `${mod.id}${extension}`;
    writeFileSync(path.join(ICON_DIR, name), Buffer.from(asset.base64, 'base64'));
    iconPath = `assets/mods/${name}`;
  }
  mod.iconPath = iconPath;
  mod.download = `${RELEASE}/${encodeURIComponent(`${mod.id}@${mod.version}`)}/${mod.file}`;
  mod.sha256 = createHash('sha256').update(mod.packed).digest('hex');
}

const catalogue = mods.map((mod) => ({
  id: mod.id,
  name: mod.name,
  author: mod.author,
  version: mod.version,
  api: mod.api,
  description: mod.description,
  tags: mod.tags,
  about: mod.about,
  changelog: mod.changelog,
  languages: mod.languages,
  icon: mod.iconPath,
  download: mod.download,
  sha256: mod.sha256,
}));

writeFileSync(path.join(ROOT, 'assets', 'data', 'mods.json'), `${JSON.stringify(catalogue, null, 2)}\n`, 'utf8');
console.log(`assets/data/mods.json  ${catalogue.length} mods`);
writeFileSync(path.join(ROOT, 'assets', 'data', 'mod-text.json'), `${JSON.stringify(modText, null, 2)}\n`, 'utf8');
console.log(`assets/data/mod-text.json  ${Object.keys(modText).length} mods`);

const tagLinks = (tags) =>
  tags.length
    ? `<div class="tag-row">${tags
        .map((tag) => `<a class="tag-pill" href="../mods.html?tag=${encodeURIComponent(tag)}">${escapeHtml(tag)}</a>`)
        .join('')}</div>`
    : '';

const page = (mod) => `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(mod.name)} for Toast Flipper</title>
  <meta name="description" content="${escapeHtml(mod.description)}">
  <link rel="canonical" href="${SITE}/mods/${mod.id}.html">
  <meta property="og:site_name" content="Toastie">
  <meta property="og:type" content="article">
  <meta property="og:title" content="${escapeHtml(mod.name)} for Toast Flipper">
  <meta property="og:description" content="${escapeHtml(mod.description)}">
  <meta property="og:url" content="${SITE}/mods/${mod.id}.html">
  <meta property="og:image" content="${SITE}/assets/og.jpg">
  <meta property="og:image:type" content="image/jpeg">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="The Toastie logo">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${escapeHtml(mod.name)} for Toast Flipper">
  <meta name="twitter:description" content="${escapeHtml(mod.description)}">
  <meta name="twitter:image" content="${SITE}/assets/og.jpg">
  <link rel="icon" href="../assets/favicon.ico" sizes="any">
  <link rel="apple-touch-icon" href="../assets/apple-touch-icon.png">
  <link rel="stylesheet" href="../styles.css?v=10">
  <script src="../assets/mod-language.js"></script>
  <script type="application/ld+json">
  {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    "itemListElement": [
      { "@type": "ListItem", "position": 1, "name": "Toastie", "item": "${SITE}/" },
      { "@type": "ListItem", "position": 2, "name": "Toast Flipper mods", "item": "${SITE}/mods.html" },
      { "@type": "ListItem", "position": 3, "name": ${JSON.stringify(`${mod.name} for Toast Flipper`)}, "item": "${SITE}/mods/${mod.id}.html" }
    ]
  }
  </script>
</head>
<body>

<header>
  <div class="shell">
    <a class="brand" href="../">
      <img src="../assets/toastie-64.png" alt="">
      <span>Toastie</span>
    </a>
    <nav>
      <a href="../mods.html" aria-current="page">Mods</a>
      <a href="../docs/install.html">Install</a>
      <a href="../docs/cli.html">CLI</a>
      <a href="../docs/mod-api.html">Mod API</a>
      <a href="https://github.com/toastieloader">GitHub</a>
    </nav>
  </div>
</header>

<main class="shell mod-page" data-mod-id="${escapeHtml(mod.id)}">
  <p class="crumb"><a href="../mods.html">Mods</a></p>

  <div class="mod-layout">
    <aside class="mod-side">
      <img class="mod-logo big" src="../${mod.iconPath}" alt="">
      <div>
        <h1><span data-mod-name>${escapeHtml(mod.name)}</span> <span class="pill">${escapeHtml(mod.version)}</span></h1>
        <p class="mod-meta">by ${escapeHtml(mod.author)}</p>
        <p class="mod-desc">${escapeHtml(mod.description)}</p>
      </div>
      ${tagLinks(mod.tags)}
      <a class="btn mod-download" href="${mod.download}" download>Download</a>
      <p class="mod-file">${escapeHtml(mod.id)}.tfm</p>
    </aside>

    <div class="mod-main">
      <section class="mod-section">
        <h2>About</h2>
        <div class="mod-about">
          ${markdown(mod.about, { dropTitle: mod.name })}
        </div>
      </section>

      <section class="mod-section">
        <h2>What changed</h2>
        <div class="mod-changelog">
          ${markdown(mod.changelog, { dropTitle: 'Changelog' }) || '<p class="meta">No changelog yet.</p>'}
        </div>
      </section>

      <section class="mod-section">
        <h2>How to install it</h2>
        <ol class="install-steps">
          <li>Press Download. The file is called <code>${escapeHtml(mod.id)}.tfm</code>.</li>
          <li>Put it in the <code>mods</code> folder inside your Toastie folder, or press Get on the mods screen in the game.</li>
          <li>Start the game from the Toastie shortcut. Right click <strong>Shop</strong> on the title screen.</li>
        </ol>
      </section>

      <p class="meta mod-hash">Version ${escapeHtml(mod.version)}, made by ${escapeHtml(mod.author)}. SHA-256 <code>${mod.sha256}</code></p>
    </div>
  </div>
</main>

<footer>
  <div class="shell">
    <div>Fan project, not connected to Lonos Games.</div>
    <nav><a href="../mods.html">Every mod</a><a href="https://github.com/toastieloader/mods">Mods on GitHub</a></nav>
  </div>
</footer>

</body>
</html>
`;

mkdirSync(path.join(ROOT, 'mods'), { recursive: true });
for (const mod of mods) {
  writeFileSync(path.join(ROOT, 'mods', `${mod.id}.html`), page(mod), 'utf8');
  console.log(`mods/${mod.id}.html  ${mod.version}`);
}

// ------------------------------------------------------------------ the list
// The cards are written straight into mods.html, so the page a search engine
// receives already holds every mod: its name, maker, description and tags. The
// script on that page only searches and filters over these cards, and now also
// only has to explain itself when the cards are missing.
const ordered = [...mods].sort((a, b) => a.name.localeCompare(b.name));

const tagPillHtml = (tags) => {
  if (!tags.length) return '';
  const first = escapeHtml(tags[0]);
  const rest = tags.length > 1
    ? ` <button class="tag-more" type="button" data-more-tag="${escapeHtml(tags.join(','))}" aria-label="Show all ${tags.length} tags">(+${tags.length - 1})</button>`
    : '';
  return `<span class="tag-pill" title="${escapeHtml(tags.join(', '))}">${first}${rest}</span>`;
};

const cardHtml = (mod) => `    <article class="mod-card">
      <div class="mod-top">
        <img class="mod-logo" src="${mod.iconPath}" alt="">
        <div class="mod-title">
          <h3><a href="mods/${encodeURIComponent(mod.id)}.html">${escapeHtml(mod.name)}</a></h3>
          <p class="mod-sub">v${escapeHtml(mod.version)} &middot; by ${escapeHtml(mod.author)}</p>
        </div>
      </div>
      <p class="mod-desc" title="${escapeHtml(mod.description)}">${escapeHtml(mod.description)}</p>
      ${tagPillHtml(mod.tags)}
      <div class="mod-foot">
        <a class="btn small" href="${escapeHtml(mod.download)}" download>Download</a>
        <a class="mod-link" href="mods/${encodeURIComponent(mod.id)}.html">What it includes</a>
      </div>
    </article>`;

// A list of the mods as data, so a search engine can read the page as one set
// of items instead of a run of independent cards.
const itemList = {
  '@context': 'https://schema.org',
  '@type': 'ItemList',
  name: 'Toast Flipper mods',
  numberOfItems: ordered.length,
  itemListElement: ordered.map((mod, index) => ({
    '@type': 'ListItem',
    position: index + 1,
    name: mod.name,
    url: `${SITE}/mods/${mod.id}.html`,
  })),
};

const LIST_PAGE = path.join(ROOT, 'mods.html');
const CARDS = /(<!-- catalogue:cards:start -->)[\s\S]*?(<!-- catalogue:cards:end -->)/;
const ITEM_LIST = /(<!-- catalogue:itemlist:start -->)[\s\S]*?(<!-- catalogue:itemlist:end -->)/;

let listPage = readFileSync(LIST_PAGE, 'utf8');
if (!CARDS.test(listPage) || !ITEM_LIST.test(listPage)) {
  throw new Error('mods.html lost its catalogue markers');
}

// The cards are inserted through a function, so a `$` inside a mod description
// is written as it is instead of being read as a replacement pattern.
listPage = listPage
  .replace(CARDS, (_, start, end) => `${start}\n${ordered.map(cardHtml).join('\n')}\n    ${end}`)
  .replace(ITEM_LIST, (_, start, end) => {
    const json = JSON.stringify(itemList, null, 2)
      .split('\n')
      .map((line) => `  ${line}`)
      .join('\n');
    return `${start}\n  <script type="application/ld+json">\n${json}\n  </script>\n  ${end}`;
  });

writeFileSync(LIST_PAGE, listPage, 'utf8');
console.log(`mods.html  ${ordered.length} cards`);
