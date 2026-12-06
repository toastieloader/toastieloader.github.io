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
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TFM_DIR = path.resolve(process.argv[2] || path.join(ROOT, '..', 'mods', 'dist'));
const RELEASE = 'https://github.com/toastieloader/mods/releases/download';
const KEY = Buffer.from('toast-flipper-modloader-tfm-v1', 'utf8');

function unpack(text) {
  const lines = String(text).split(/\r?\n/);
  if (lines[0].trim() !== 'TFM1') throw new Error('not a TFM mod file');
  const body = lines.slice(1).join('').trim();
  const bytes = Buffer.from(body, 'base64');
  for (let i = 0; i < bytes.length; i++) bytes[i] ^= KEY[i % KEY.length];
  return JSON.parse(bytes.toString('utf8'));
}

const escapeHtml = (text) =>
  String(text).replace(/[&<>"]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[character]);

function inline(text) {
  return escapeHtml(text)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2">$1</a>');
}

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

const mods = [];
for (const file of readdirSync(TFM_DIR).sort()) {
  if (!file.toLowerCase().endsWith('.tfm')) continue;
  const text = readFileSync(path.join(TFM_DIR, file), 'utf8');
  const data = unpack(text);
  const id = data.name;
  mods.push({
    id,
    file,
    text,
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
  mod.sha256 = createHash('sha256').update(mod.text, 'utf8').digest('hex');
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
  icon: mod.iconPath,
  download: mod.download,
  sha256: mod.sha256,
}));

writeFileSync(path.join(ROOT, 'assets', 'data', 'mods.json'), `${JSON.stringify(catalogue, null, 2)}\n`, 'utf8');
console.log(`assets/data/mods.json  ${catalogue.length} mods`);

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
  <link rel="icon" href="../assets/favicon.ico" sizes="any">
  <link rel="apple-touch-icon" href="../assets/apple-touch-icon.png">
  <link rel="stylesheet" href="../styles.css?v=9">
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

<main class="shell mod-page">
  <p class="crumb"><a href="../mods.html">Mods</a></p>

  <div class="mod-layout">
    <aside class="mod-side">
      <img class="mod-logo big" src="../${mod.iconPath}" alt="">
      <div>
        <h1>${escapeHtml(mod.name)} <span class="pill">${escapeHtml(mod.version)}</span></h1>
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
