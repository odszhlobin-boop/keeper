'use strict';

/**
 * Загрузка шрифтов для интерфейса: Inter (UI) и Golos Text (заголовки).
 * Оба с кириллицей и по лицензии OFL. Файлы кладутся в src/assets/fonts,
 * рядом генерируется fonts.css с локальными путями — приложение работает
 * без внешней сети (CSP: font-src 'self').
 *
 * Google отдаёт вариативные шрифты: один файл на набор символов, поэтому
 * на семейство получается два файла (латиница, кириллица) с диапазоном весов.
 *
 * Запуск: node tools/fetch-fonts.js
 */

const fs = require('fs');
const path = require('path');

const OUT_DIR = path.join(__dirname, '..', 'src', 'assets', 'fonts');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const FAMILIES = [
  { css: 'Inter:wght@100..900', slug: 'inter', weights: '100 900' },
  { css: 'Golos+Text:wght@400..900', slug: 'golos-text', weights: '400 900' },
];

const LATIN = 'U+0000-00FF';
const CYRILLIC = 'U+0301, U+0400-045F';

function subsetOf(range) {
  if (range.startsWith(LATIN)) return 'latin';
  if (range.startsWith(CYRILLIC)) return 'cyrillic';
  return null;
}

async function fetchText(url) {
  const response = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!response.ok) throw new Error('HTTP ' + response.status + ' для ' + url);
  return response.text();
}

function parseBlocks(css) {
  const blocks = [];
  const pattern = /@font-face\s*\{([^}]+)\}/g;
  let match;
  while ((match = pattern.exec(css))) {
    const body = match[1];
    const family = /font-family:\s*'([^']+)'/.exec(body);
    const url = /url\((https:[^)]+\.woff2)\)/.exec(body);
    const range = /unicode-range:\s*([^;]+);/.exec(body);
    if (!family || !url || !range) continue;
    blocks.push({ family: family[1], url: url[1], range: range[1].replace(/\s+/g, ' ').trim() });
  }
  return blocks;
}

(async () => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const old of fs.readdirSync(OUT_DIR)) {
    if (old.endsWith('.woff2') || old === 'fonts.css') fs.unlinkSync(path.join(OUT_DIR, old));
  }

  const rules = [];

  for (const family of FAMILIES) {
    const cssUrl = 'https://fonts.googleapis.com/css2?family=' + family.css + '&display=swap';
    const blocks = parseBlocks(await fetchText(cssUrl));
    const seen = new Map();

    for (const block of blocks) {
      const subset = subsetOf(block.range);
      if (!subset || seen.has(subset)) continue;
      seen.set(subset, true);

      const name = family.slug + '-' + subset + '.woff2';
      const response = await fetch(block.url, { headers: { 'User-Agent': UA } });
      if (!response.ok) throw new Error('не скачался ' + block.url);
      const buffer = Buffer.from(await response.arrayBuffer());
      fs.writeFileSync(path.join(OUT_DIR, name), buffer);
      console.log(name + ' — ' + Math.round(buffer.length / 1024) + ' КБ');

      rules.push([
        '@font-face {',
        "  font-family: '" + block.family + "';",
        '  font-style: normal;',
        '  font-weight: ' + family.weights + ';',
        '  font-display: swap;',
        "  src: url('./" + name + "') format('woff2');",
        '  unicode-range: ' + block.range + ';',
        '}',
      ].join('\n'));
    }
  }

  const header = [
    '/* Шрифты интерфейса. Сгенерировано tools/fetch-fonts.js — не править вручную. */',
    '/* Inter — UI, Golos Text — заголовки. Оба OFL, кириллица + латиница, работают офлайн. */',
    '',
  ].join('\n');

  fs.writeFileSync(path.join(OUT_DIR, 'fonts.css'), header + rules.join('\n\n') + '\n');
  console.log('\nготово: fonts.css, файлов ' + (rules.length));
})().catch((error) => {
  console.error('ошибка: ' + error.message);
  process.exit(1);
});
