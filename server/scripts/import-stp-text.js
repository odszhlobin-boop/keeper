'use strict';

/**
 * Импорт папки с текстовыми PDF в один раздел картотеки.
 *
 *   node server/scripts/import-stp-text.js --dir "D:\DSH\СТП_текст"
 *   node server/scripts/import-stp-text.js --dir "..." --replace --apply
 *
 * Без --apply показывает план: номер, наименование, страницы, теги.
 * С --apply копирует файлы в хранилище, создаёт карточки, извлекает текст, ставит теги.
 * --replace предварительно удаляет все документы, разделы и теги (чистый старт).
 * --section задаёт имя раздела (по умолчанию «СТП на рабочем месте диспетчера»).
 *
 * Документы создаются бессрочными: без даты ввода в действие и без срока.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const config = require('../lib/config');
const db = require('../lib/db');
const filesService = require('../lib/files');
const documentsService = require('../lib/documents');
const { extractPdfText } = require('../lib/pdfText');
const audit = require('../lib/audit');

// ---------------------------------------------------------------- аргументы

function argValue(name, fallback = null) {
  const index = process.argv.indexOf(name);
  if (index === -1) return fallback;
  const value = process.argv[index + 1];
  return value && !value.startsWith('--') ? value : fallback;
}

const DIR = argValue('--dir');
const SECTION_NAME = argValue('--section', 'СТП на рабочем месте диспетчера');
const APPLY = process.argv.includes('--apply');
const REPLACE = process.argv.includes('--replace');
const WIPE_ONLY = process.argv.includes('--wipe');

// ---------------------------------------------------------------- разбор имён

/** Ручные уточнения там, где из имени файла ничего не вывести. */
const OVERRIDES = {
  'СТП 33240.04.181-26': {
    title: 'Правила организации технического обслуживания и ремонта оборудования, зданий и сооружений электростанций и сетей ГПО «Белэнерго»',
  },
  'СТП 33240.01.211-25_ОДУ.Ликвидации нештатных ситуаций в ОЭС РБ_Итог': {
    reg: 'СТП 33240.01.211-25',
    title: 'ОДУ. Ликвидация нештатных ситуаций в ОЭС РБ',
  },
  'СТП 33240.20.501-23 ПТЭ третье издание с 15.03.2023': {
    title: 'Правила технической эксплуатации электрических станций и сетей (издание третье, с 15.03.2023)',
  },
};

function cleanText(value) {
  return String(value || '')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s*\.\.+\s*/g, '. ')
    .replace(/^[\s.]+|[\s.]+$/g, '')
    .trim();
}

/** НАЗВАНИЯ КАПСОМ приводим к обычному виду: «ТРАНСФОРМАТОРЫ СИЛОВЫЕ» → «Трансформаторы силовые». */
function normalizeCase(title) {
  const text = String(title || '');
  const letters = text.replace(/[^A-Za-zА-Яа-яЁё]/g, '');
  if (letters.length < 20) return text;
  const upper = letters.replace(/[^A-ZА-ЯЁ]/g, '').length;
  if (upper / letters.length < 0.85) return text;
  const lower = text.toLocaleLowerCase('ru-RU');
  return lower.charAt(0).toLocaleUpperCase('ru-RU') + lower.slice(1);
}
function fixGrammar(title) {
  return String(title || '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^Инструкцию(?=\s|$)/i, 'Инструкция')
    .replace(/\s+Итог$/i, '')
    .trim();
}

/**
 * Разбирает имя файла на регистрационный номер и наименование.
 * Возвращает { reg, title, synthetic } — synthetic помечает документы без номера.
 */
function parseBaseName(base, syntheticIndex) {
  const text = cleanText(base.replace(/\.pdf$/i, ''));

  // Изменение №1 к СТП …
  let match = /^Изменение\s+[N№]\s*(\d+)\s+к\s+(СТП\s+[\d.\-]+)\s*(.*)$/i.exec(text);
  if (match) {
    return { reg: `Изменение №${match[1]} к ${match[2].replace(/\s+/g, ' ')}`, title: fixGrammar(match[3] || ''), synthetic: false };
  }

  // СТП 09110.20.818-12 / ТП 09110.04.153-10
  match = /^(СТП|ТП)\s+(\d{5}\.\d{2}\.\d{3}-\d{2})\s*(.*)$/i.exec(text);
  if (match) {
    return { reg: `${match[1].toUpperCase()} ${match[2]}`, title: fixGrammar(match[3] || ''), synthetic: false };
  }

  // 33240.01.108-22 — код без префикса
  match = /^(\d{5}\.\d{2}\.\d{3}-\d{2})\s+(.+)$/.exec(text);
  if (match) {
    return { reg: `СТП ${match[1]}`, title: fixGrammar(match[2]), synthetic: false };
  }

  // ТКП 339-2022 (33240) …
  match = /^ТКП\s+(\d+-\d{4})\s*(?:\(\d+\))?\s*(.*)$/i.exec(text);
  if (match) {
    return { reg: `ТКП ${match[1]}`, title: fixGrammar(match[2] || ''), synthetic: false };
  }

  // ГОСТ 14209-85 …
  match = /^ГОСТ\s+(\d+-\d+)\s+(.*)$/i.exec(text);
  if (match) {
    return { reg: `ГОСТ ${match[1]}`, title: fixGrammar(match[2]), synthetic: false };
  }

  // №130 13.06.2024. Инструкция …
  match = /^№\s*(\d+)\s+(\d{2}\.\d{2}\.\d{4})\.?\s*(.*)$/.exec(text);
  if (match) {
    return { reg: `Приказ №${match[1]} от ${match[2]}`, title: fixGrammar(match[3] || ''), synthetic: false };
  }

  // №46 Классификатор МЧС
  match = /^№\s*(\d+)\s+(.*)$/.exec(text);
  if (match) {
    return { reg: `Приказ №${match[1]}`, title: fixGrammar(match[2]), synthetic: false };
  }

  // Правила электроснабжения_Постановление … № 1394
  match = /^Правила\s+электроснабжения.*?от\s+([\d.]+)\s+№\s*(\d+)/i.exec(text);
  if (match) {
    return { reg: `Постановление СМ РБ № ${match[2]} от ${match[1]}`, title: 'Правила электроснабжения', synthetic: false };
  }

  // Постановление Совета Министров РБ от 15.01.2004 №30
  match = /^Постановление\s+Совета\s+Министров.*?от\s+([\d.]+)\s+№\s*(\d+)/i.exec(text);
  if (match) {
    return { reg: `Постановление СМ РБ №${match[2]} от ${match[1]}`, title: text, synthetic: false };
  }

  // без номера: БН-01, БН-02 …
  return {
    reg: `БН-${String(syntheticIndex).padStart(2, '0')}`,
    title: fixGrammar(text),
    synthetic: true,
  };
}

/** Разбор имени + ручные уточнения (можно задать только номер или только название). */
function parseName(base, syntheticIndex) {
  const parsed = parseBaseName(base, syntheticIndex);
  const override = OVERRIDES[base];
  const result = override ? { ...parsed, ...override } : parsed;
  return { ...result, title: normalizeCase(result.title) };
}

// ---------------------------------------------------------------- теги

/**
 * Темы документа. Порядок важен только при равенстве баллов: выше — точнее.
 * Баллы: совпадение в наименовании — 5, в тексте — до 3.
 */
const TAG_RULES = [
  ['релейная защита и автоматика', /релейн|противоаварийн|автоматик[аи](?![а-яё])|рза(?![а-яё])/i],
  ['оперативно-диспетчерское управление', /диспетчер|оперативн|переключен|оду(?![а-яё])|ликвидац|нештатн/i],
  ['электрические сети и подстанции', /электроустановк|электрическ[а-яё]*\s+сет|подстанц|распределительн|напряжени/i],
  ['воздушные линии', /воздушн[а-яё]*\s+лини|линии электропередачи|лэп(?![а-яё])|опор[аы](?![а-яё])/i],
  ['заземление и изоляция', /заземлен|нейтрал|изоляц|элегаз/i],
  ['трансформаторы и масла', /трансформатор|масл|реактор/i],
  ['аккумуляторные батареи', /аккумулятор/i],
  ['пожарная безопасность', /пожар|тушени|пожаротуш|огнетуш/i],
  ['охрана труда', /несчастн|травм|индивидуальн[а-яё]*\s+защит|термическ|электробезопасн/i],
  ['персонал и обучение', /персонал|трениров|обучен|квалификац/i],
  ['ремонт и техническое обслуживание', /ремонт|техническ[а-яё]*\s+обслуж|обслуживан|норм[аы]\s+времени/i],
  ['испытания и диагностика', /испытан|диагност|контрол[ья](?![а-яё])|измерени|инфракрасн/i],
  ['проектирование и нормы', /проектирован|норм[аы](?![а-яё])|норматив/i],
  ['учёт нарушений и аварий', /расследован|учет|учёт|нарушен|отказ|авари|инцидент/i],
  ['техническая документация', /документац|ведени[ея]\s+документ|схем[аы](?![а-яё])|паспорт/i],
  ['информационные модели и системы', /модел|классификатор|информационн|автоматизированн|систем[аы](?![а-яё])/i],
  ['энергосбережение и топливо', /энергосбереж|топлив|экономи[ия]/i],
  ['безопасность и защита', /безопасн|чрезвычайн|защит[а-яё]*\s+населени/i],
  ['качество электроэнергии', /качеств/i],
  ['эксплуатация оборудования', /эксплуатац|техническ[а-яё]*\s+состояни/i],
  ['метрология и измерения', /метролог|поверк|калибровк|прибор[аы](?![а-яё])/i],
];

/** Вид документа — ставится всегда: по нему удобно фильтровать. */
const TYPE_TAGS = [
  [/^изменени[ея]\s/i, 'изменение'],
  [/инструкц/i, 'инструкция'],
  [/правил/i, 'правила'],
  [/методич/i, 'методические указания'],
  [/положени/i, 'положение'],
  [/классификатор/i, 'классификатор'],
  [/постановлени/i, 'постановление'],
  [/норм[аы](?![а-яё])/i, 'нормы'],
  [/указани/i, 'указания'],
  [/стандарт/i, 'стандарт'],
  [/приказ/i, 'приказ'],
];

/**
 * Сколько тегов положено документу: вид + темы по объёму.
 * До 20 страниц — 2, до 60 — 3, до 150 — 4, крупнее — 5.
 */
function tagsBudget(pages) {
  if (pages <= 60) return 3;
  if (pages <= 150) return 4;
  return 5;
}

/** Вид документа по наименованию (для тега и как запасной вариант). */
function typeTag(title) {
  const match = TYPE_TAGS.find(([pattern]) => pattern.test(title));
  return match ? match[1] : null;
}

/** Подбор тегов: вид документа + темы, взвешенные по наименованию и тексту. */
function pickTags(title, text, pages) {
  const budget = tagsBudget(pages);
  const type = typeTag(title);
  const chosen = type ? [type] : [];

  const scored = [];
  const sample = String(text || '').slice(0, 30000);

  for (const [tag, pattern] of TAG_RULES) {
    let score = 0;
    const titleMatches = title.match(new RegExp(pattern.source, 'gi'));
    if (titleMatches) score += titleMatches.length * 5;
    const textMatches = sample.match(new RegExp(pattern.source, 'gi'));
    // одно упоминание в тексте — ещё не тема: считаем от двух попаданий
    if (textMatches) score += Math.min(2, Math.floor(textMatches.length / 2));
    if (score > 0) scored.push({ tag, score });
  }

  scored.sort((a, b) => b.score - a.score);
  for (const item of scored) {
    if (chosen.length >= budget) break;
    if (!chosen.includes(item.tag)) chosen.push(item.tag);
  }

  if (chosen.length === 0) chosen.push('прочее');
  return chosen;
}

// ---------------------------------------------------------------- страницы

async function countPages(filePath) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const data = new Uint8Array(fs.readFileSync(filePath));
  const task = pdfjs.getDocument({ data, useWorkerFetch: false, isEvalSupported: false });
  try {
    const document = await task.promise;
    return document.numPages;
  } finally {
    // в pdf.js 6 у документа нет destroy(): освобождает задачу загрузки
    await task.destroy();
  }
}

// ---------------------------------------------------------------- база

/**
 * Пересчёт тегов по уже сохранённому тексту: файлы не трогаем, извлечение
 * не повторяем. Полезно, когда поменялись правила подбора тегов.
 */
async function retagAll(apply) {
  const rows = await db.query(
    `SELECT D.ID, D.REG_NUMBER, D.TITLE,
            CAST(SUBSTRING(T.CONTENT FROM 1 FOR 8000) AS VARCHAR(8000)) AS SAMPLE,
            T.PAGE_COUNT
       FROM DOCUMENTS D
       LEFT JOIN DOC_TEXT T ON T.DOCUMENT_ID = D.ID
      WHERE D.IS_DELETED = 0
      ORDER BY D.ID`
  );

  let changed = 0;
  for (const row of rows) {
    const title = row.title || '';
    const pages = Number(row.page_count) || 0;
    const sample = typeof row.sample === 'string' ? row.sample : '';
    const tags = pickTags(title, sample, pages).slice().sort();

    const current = await db.query(
      `SELECT T.NAME FROM DOC_TAGS DT JOIN TAGS T ON T.ID = DT.TAG_ID
        WHERE DT.DOCUMENT_ID = ? ORDER BY T.NAME`,
      [row.id]
    );
    const before = current.map((item) => item.name).sort();
    const same = before.length === tags.length && before.every((name, index) => name === tags[index]);
    if (same) continue;

    changed += 1;
    console.log(`  ${apply ? '~' : '·'} ${row.reg_number}: ${tags.join(', ')}`);
    if (!apply) continue;

    await db.execute('DELETE FROM DOC_TAGS WHERE DOCUMENT_ID = ?', [row.id]);
    for (const tag of tags) {
      const tagId = await ensureTag(tag);
      await db.execute('INSERT INTO DOC_TAGS (DOCUMENT_ID, TAG_ID) VALUES (?, ?)', [row.id, tagId]);
    }
  }

  if (apply) {
    // теги, на которые больше никто не ссылается, убираем из справочника
    await db.execute('DELETE FROM TAGS WHERE ID NOT IN (SELECT DISTINCT TAG_ID FROM DOC_TAGS)');
    const left = await db.query('SELECT COUNT(*) AS CNT FROM TAGS');
    console.log(`тегов в справочнике: ${Number(left[0].cnt)}`);
  }
  console.log(`документов к обновлению: ${changed} из ${rows.length}`);
}

async function wipeAll(log) {
  const fileRows = await db.query('SELECT ID, STORED_PATH FROM DOC_FILES');
  for (const row of fileRows) filesService.removeStored(row.stored_path);
  log(`  удалено файлов с диска: ${fileRows.length}`);

  await db.execute('DELETE FROM DOC_FILES');
  await db.execute('DELETE FROM DOC_TAGS');
  await db.execute('DELETE FROM DOC_TEXT');
  await db.execute('DELETE FROM DOCUMENTS');
  await db.execute('DELETE FROM SECTIONS');
  await db.execute('DELETE FROM TAGS');
  log('  очищены таблицы: DOC_FILES, DOC_TAGS, DOC_TEXT, DOCUMENTS, SECTIONS, TAGS');
}

async function createSection(name) {
  const inserted = await db.queryOne(
    `INSERT INTO SECTIONS (PARENT_ID, NAME, PATH, LEVEL_NO, SORT_ORDER, COLOR, ICON, DESCRIPTION)
     VALUES (NULL, ?, ?, 1, 10, ?, ?, ?) RETURNING ID`,
    [name, String(Date.now()), '#0f6cbd', 'folder', 'Оперативная документация диспетчера']
  );
  const id = Number(inserted.id);
  await db.execute('UPDATE SECTIONS SET PATH = ? WHERE ID = ?', [String(id), id]);
  return id;
}

async function ensureTag(name) {
  const norm = name.toUpperCase();
  const existing = await db.queryOne('SELECT ID FROM TAGS WHERE NORM_NAME = ?', [norm]);
  if (existing) return Number(existing.id);
  const inserted = await db.queryOne('INSERT INTO TAGS (NAME, NORM_NAME) VALUES (?, ?) RETURNING ID', [name, norm]);
  return Number(inserted.id);
}

async function importFile(filePath, sectionId, syntheticIndex, log) {
  const fileName = path.basename(filePath);
  const base = fileName.replace(/\.pdf$/i, '');
  const parsed = parseName(base, syntheticIndex);

  const temp = path.join(os.tmpdir(), `keeper-import-${process.pid}-${Date.now()}.pdf`);
  fs.copyFileSync(filePath, temp);
  const stored = await filesService.storeUpload(temp, fileName);

  const extraction = await extractPdfText(stored.absolutePath);
  const pages = extraction.pages || 0;
  const title = parsed.title || base;

  const inserted = await db.queryOne(
    `INSERT INTO DOCUMENTS (REG_NUMBER, TITLE, SECTION_ID, IS_CANCELLED, ROW_VERSION, IS_DELETED)
     VALUES (?, ?, ?, 0, 1, 0) RETURNING ID`,
    [parsed.reg, title.slice(0, 500), sectionId]
  );
  const documentId = Number(inserted.id);

  await db.execute(
    `INSERT INTO DOC_FILES (DOCUMENT_ID, KIND, ORIGINAL_NAME, STORED_PATH, MIME, SIZE_BYTES, SHA256)
     VALUES (?, 'MAIN', ?, ?, ?, ?, ?)`,
    [documentId, fileName.slice(0, 255), stored.storedPath, stored.mime, stored.sizeBytes, stored.sha256]
  );

  await documentsService.saveDocumentText(documentId, extraction);
  await documentsService.rebuildSearchText(documentId);

  const tags = pickTags(title, extraction.text, pages);
  for (const tag of tags) {
    const tagId = await ensureTag(tag);
    await db.execute('INSERT INTO DOC_TAGS (DOCUMENT_ID, TAG_ID) VALUES (?, ?)', [documentId, tagId]);
  }

  await audit.writeAudit({
    action: 'IMPORT_DOCUMENT',
    entity: 'DOCUMENT',
    entityId: documentId,
    documentId,
    payload: { regNumber: parsed.reg, title, pages, file: fileName, tags },
  });

  log(`  + ${parsed.reg} — ${title.slice(0, 60)} (${pages} стр., ${tags.join(', ')})`);
  return { documentId, pages, tags };
}

// ---------------------------------------------------------------- запуск

(async () => {
  if (process.argv.includes('--retag')) {
    console.log(`[retag] пересчёт тегов по сохранённому тексту, режим: ${APPLY ? 'применить' : 'план'}`);
    await retagAll(APPLY);
    process.exit(0);
  }

  if (!DIR || !fs.existsSync(DIR)) {
    console.error('[import] укажите существующую папку: --dir "D:\\DSH\\СТП_текст"');
    process.exit(1);
  }

  const files = fs.readdirSync(DIR)
    .filter((name) => name.toLowerCase().endsWith('.pdf'))
    .sort((a, b) => a.localeCompare(b, 'ru'));

  console.log(`[import] папка: ${DIR}`);
  console.log(`[import] документов: ${files.length}`);
  console.log(`[import] раздел: «${SECTION_NAME}»`);
  console.log(`[import] режим: ${APPLY ? (REPLACE ? 'применить, предварительно очистив базу' : 'применить') : 'план без изменений'}`);
  if (WIPE_ONLY) console.log('[import] только очистка, импорт пропускается');

  const plan = [];
  let synthetic = 0;
  const seen = new Map();

  for (const fileName of files) {
    const base = fileName.replace(/\.pdf$/i, '');
    let pages = 0;
    try {
      pages = await countPages(path.join(DIR, fileName));
    } catch (error) {
      console.error(`  ! не читается: ${fileName} — ${error.message}`);
    }
    const parsed = parseName(base, synthetic + 1);
    if (parsed.synthetic) synthetic += 1;
    if (seen.has(parsed.reg)) {
      console.warn(`  ! повтор номера ${parsed.reg}: «${fileName}» и «${seen.get(parsed.reg)}»`);
    } else {
      seen.set(parsed.reg, fileName);
    }
    const tags = pickTags(parsed.title || base, '', pages);
    plan.push({ fileName, reg: parsed.reg, title: parsed.title || base, pages, tags });
  }

  console.log('\n№   СТР  НОМЕР                              НАИМЕНОВАНИЕ / ТЕГИ');
  console.log('-'.repeat(120));
  plan.forEach((item, index) => {
    console.log(
      `${String(index + 1).padStart(2)}  ${String(item.pages).padStart(4)}  ${item.reg.padEnd(34)} ${item.title.slice(0, 60)}`
    );
    console.log(`${' '.repeat(42)}теги: ${item.tags.join(' · ')}`);
  });
  console.log('-'.repeat(120));
  console.log(`всего: ${plan.length} документов, ${plan.reduce((sum, item) => sum + item.pages, 0)} страниц`);

  if (!APPLY) {
    console.log('\n[import] это план. Для записи добавьте --apply (и --replace для очистки базы)');
    process.exit(0);
  }

  if (REPLACE) {
    console.log('\n[import] очистка базы…');
    await wipeAll((line) => console.log(line));
  }

  if (WIPE_ONLY) {
    console.log('[import] очистка выполнена');
    process.exit(0);
  }

  console.log('\n[import] создаю раздел…');
  const sectionId = await createSection(SECTION_NAME);
  console.log(`  раздел #${sectionId}: «${SECTION_NAME}»`);

  console.log('\n[import] импорт…');
  let imported = 0;
  let syntheticCounter = 0;
  for (const item of plan) {
    if (item.reg.startsWith('БН-')) syntheticCounter += 1;
    try {
      await importFile(path.join(DIR, item.fileName), sectionId, syntheticCounter, (line) => console.log(line));
      imported += 1;
    } catch (error) {
      console.error(`  ! ${item.fileName}: ${error.message}`);
    }
  }

  console.log('\n' + '='.repeat(60));
  console.log(`импортировано: ${imported} из ${plan.length}`);
  console.log(`раздел: «${SECTION_NAME}» (#${sectionId})`);
  const tags = await db.query('SELECT COUNT(*) AS CNT FROM TAGS');
  console.log(`тегов в справочнике: ${Number(tags[0].cnt)}`);
  process.exit(0);
})().catch((error) => {
  console.error('[import] ОШИБКА:', error.message);
  process.exit(1);
});
