'use strict';

/**
 * Импорт папки с документацией в картотеку KEEPER.
 *
 *   node server/scripts/import-documents.js --dir "D:\DSH\СТП\СТП на рабочем месте"
 *   node server/scripts/import-documents.js --dir "..." --apply
 *
 * Без --apply — только показывает, что будет создано (БД не нужна).
 * С --apply — создаёт карточки, копирует файлы в хранилище KEEPER и пишет аудит.
 */

const fs = require('fs');
const path = require('path');

const { parseDocumentName, syntheticRegNumber } = require('./lib/filename-parser');

const EXTENSIONS = new Set([
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.odt', '.ods',
  '.rtf', '.txt', '.jpg', '.jpeg', '.png', '.tif', '.tiff', '.zip',
]);

function argValue(name, fallback = null) {
  const index = process.argv.indexOf(name);
  if (index === -1) return fallback;
  const value = process.argv[index + 1];
  return value && !value.startsWith('--') ? value : fallback;
}

function hasFlag(name) {
  return process.argv.includes(name);
}

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (EXTENSIONS.has(path.extname(entry.name).toLowerCase())) out.push(full);
  }
  return out;
}

function pad(value, width) {
  const text = String(value);
  return text.length >= width ? text : text + ' '.repeat(width - text.length);
}

function cut(value, width) {
  const text = String(value ?? '');
  return text.length > width ? text.slice(0, width - 1) + '…' : text;
}

function buildPlan(dir, limit) {
  const files = walk(dir).sort((a, b) => a.localeCompare(b, 'ru'));
  const selected = limit ? files.slice(0, limit) : files;
  const seen = new Map();
  let unnumbered = 0;

  return selected.map((filePath, index) => {
    const baseName = path.basename(filePath, path.extname(filePath));
    const parsed = parseDocumentName(baseName);
    let regNumber = parsed.regNumber;
    if (!regNumber) {
      unnumbered += 1;
      regNumber = syntheticRegNumber(unnumbered);
    }

    const duplicateOf = seen.get(regNumber.toUpperCase());
    if (!duplicateOf) seen.set(regNumber.toUpperCase(), filePath);

    return {
      index: index + 1,
      filePath,
      relativePath: path.relative(dir, filePath),
      fileName: path.basename(filePath),
      sizeBytes: fs.statSync(filePath).size,
      regNumber,
      title: parsed.title,
      year: parsed.year,
      tags: parsed.tags,
      isAmendment: parsed.isAmendment,
      duplicateOf,
    };
  });
}

function printPlan(rows, dir, options) {
  console.log(`Источник: ${dir}`);
  console.log(`Файлов: ${rows.length} · объём: ${(rows.reduce((sum, row) => sum + row.sizeBytes, 0) / 1024 / 1024).toFixed(1)} МБ`);
  console.log(`Раздел: ${options.section} · срок действия: ${options.validUntil || (options.validMonths ? `дата документа + ${options.validMonths} мес.` : 'не задан (бессрочно)')}`);
  console.log('');
  console.log(`${pad('№', 3)} ${pad('НОМЕР', 38)} ${pad('ГОД', 5)} ${pad('МБ', 6)} НАЗВАНИЕ`);
  console.log('-'.repeat(140));
  for (const row of rows) {
    console.log([
      pad(row.index, 3),
      pad(cut(row.regNumber, 37), 38),
      pad(row.year || '—', 5),
      pad((row.sizeBytes / 1024 / 1024).toFixed(1), 6),
      cut(row.title, 72),
    ].join(' '));
  }
  console.log('-'.repeat(140));

  const duplicates = rows.filter((row) => row.duplicateOf);
  if (duplicates.length > 0) {
    console.log('');
    console.log('ВНИМАНИЕ, повторяющиеся номера:');
    for (const row of duplicates) {
      console.log(`  ${row.regNumber} — ${row.relativePath} (уже: ${path.basename(row.duplicateOf)})`);
    }
  }

  const amendments = rows.filter((row) => row.isAmendment);
  if (amendments.length > 0) {
    console.log('');
    console.log(`Изменений к документам: ${amendments.length}`);
  }
}

// ---------------------------------------------------------------- импорт
async function applyPlan(rows, dir, options) {
  require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

  const db = require('../lib/db');
  const config = require('../lib/config');
  const filesService = require('../lib/files');
  const documentsService = require('../lib/documents');
  const audit = require('../lib/audit');
  const { extractPdfText } = require('../lib/pdfText');

  await db.testConnection();

  const sectionId = await ensureSection(db, options.section);
  const tagIds = new Map();

  const summary = { created: 0, skipped: 0, failed: 0, files: 0, bytes: 0 };

  console.log(`Раздел #${sectionId} «${options.section}», хранилище: ${config.files.root}`);
  console.log('');

  for (const row of rows) {
    try {
      const existing = await db.queryOne(
        'SELECT ID FROM DOCUMENTS WHERE UPPER(REG_NUMBER) = UPPER(?)',
        [row.regNumber]
      );
      if (existing) {
        summary.skipped += 1;
        console.log(`  · ${row.regNumber} — уже есть (id ${existing.id}), пропуск`);
        continue;
      }

      const docDate = row.year ? `${row.year}-01-01` : null;
      const validUntil = options.validUntil || addMonths(docDate, options.validMonths);

      const inserted = await db.queryOne(
        `INSERT INTO DOCUMENTS (REG_NUMBER, TITLE, ANNOTATION, SECTION_ID,
                                DOC_DATE, EFFECTIVE_DATE, VALID_UNTIL, NOTES)
         VALUES (?, ?, NULL, ?, ?, NULL, ?, ?) RETURNING ID`,
        [row.regNumber, row.title, sectionId, docDate, validUntil,
          `Импортировано из папки: ${row.relativePath}`]
      );
      const documentId = Number(inserted.id);

      const stored = await copyIntoStorage(filesService, row.filePath, row.fileName);
      await db.execute(
        `INSERT INTO DOC_FILES (DOCUMENT_ID, KIND, ORIGINAL_NAME, STORED_PATH, MIME, SIZE_BYTES, SHA256)
         VALUES (?, 'MAIN', ?, ?, ?, ?, ?)`,
        [documentId, row.fileName.slice(0, 255), stored.storedPath, stored.mime, stored.sizeBytes, stored.sha256]
      );
      summary.files += 1;
      summary.bytes += stored.sizeBytes;

      for (const tagName of row.tags) {
        if (!tagIds.has(tagName)) tagIds.set(tagName, await ensureTag(db, tagName));
        const tagId = tagIds.get(tagName);
        await db.execute(
          `INSERT INTO DOC_TAGS (DOCUMENT_ID, TAG_ID)
           SELECT ?, ? FROM RDB$DATABASE
            WHERE NOT EXISTS (SELECT 1 FROM DOC_TAGS WHERE DOCUMENT_ID = ? AND TAG_ID = ?)`,
          [documentId, tagId, documentId, tagId]
        );
      }

      if (row.fileName.toLowerCase().endsWith('.pdf')) {
        const extraction = await extractPdfText(stored.absolutePath);
        await documentsService.saveDocumentText(documentId, extraction);
        if (extraction.chars === 0) {
          console.log(`    · текстового слоя нет (скан), ${extraction.pages} стр. — нужен OCR`);
        }
      }

      await documentsService.rebuildSearchText(documentId);
      await audit.writeAudit({
        action: 'IMPORT_DOCUMENT',
        entity: 'DOCUMENT',
        entityId: documentId,
        documentId,
        payload: { source: row.relativePath, bytes: stored.sizeBytes },
      });

      summary.created += 1;
      console.log(`  + ${row.regNumber} — ${cut(row.title, 60)} (${(stored.sizeBytes / 1024 / 1024).toFixed(1)} МБ)`);
    } catch (error) {
      summary.failed += 1;
      console.error(`  ! ${row.regNumber}: ${error.message}`);
    }
  }

  console.log('');
  console.log('='.repeat(60));
  console.log(`Создано карточек: ${summary.created}`);
  console.log(`Пропущено (номер занят): ${summary.skipped}`);
  console.log(`Ошибок: ${summary.failed}`);
  console.log(`Файлов скопировано: ${summary.files} (${(summary.bytes / 1024 / 1024).toFixed(1)} МБ)`);
  console.log('='.repeat(60));

  db.destroy();
  return summary;
}

/** Копия исходника во временный файл, чтобы storeUpload перенёс копию, а не оригинал. */
async function copyIntoStorage(filesService, sourcePath, originalName) {
  const config = require('../lib/config');
  const tempDir = path.join(config.files.root, 'tmp');
  if (!fs.existsSync(tempDir)) fs.mkdirSync(tempDir, { recursive: true });
  const tempPath = path.join(tempDir, `import-${Date.now()}-${path.basename(sourcePath)}`);
  fs.copyFileSync(sourcePath, tempPath);
  try {
    return await filesService.storeUpload(tempPath, originalName);
  } finally {
    if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
  }
}

function addMonths(isoDate, months) {
  if (!isoDate || !months) return null;
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + Number(months));
  return date.toISOString().slice(0, 10);
}

async function ensureSection(db, name) {
  const existing = await db.queryOne('SELECT ID FROM SECTIONS WHERE UPPER(NAME) = UPPER(?)', [name]);
  if (existing) return Number(existing.id);

  const inserted = await db.queryOne(
    `INSERT INTO SECTIONS (PARENT_ID, NAME, PATH, LEVEL_NO, SORT_ORDER, COLOR, ICON, DESCRIPTION)
     VALUES (NULL, ?, 'tmp', 1, 50, '#0f6cbd', 'book-open', ?) RETURNING ID`,
    [name, 'Импортированные документы']
  );
  const id = Number(inserted.id);
  await db.execute('UPDATE SECTIONS SET PATH = ? WHERE ID = ?', [String(id), id]);
  return id;
}

async function ensureTag(db, name) {
  const norm = name.toUpperCase();
  const existing = await db.queryOne('SELECT ID FROM TAGS WHERE NORM_NAME = ?', [norm]);
  if (existing) return Number(existing.id);
  const inserted = await db.queryOne(
    'INSERT INTO TAGS (NAME, NORM_NAME) VALUES (?, ?) RETURNING ID',
    [name, norm]
  );
  return Number(inserted.id);
}

// ---------------------------------------------------------------- запуск
async function main() {
  const dir = argValue('--dir');
  if (!dir) {
    console.error('Укажите папку: --dir "D:\\путь\\к\\документам"');
    process.exit(1);
  }
  if (!fs.existsSync(dir)) {
    console.error(`Папка не найдена: ${dir}`);
    process.exit(1);
  }

  const options = {
    section: argValue('--section') || path.basename(dir),
    validUntil: argValue('--valid-until'),
    validMonths: argValue('--valid-months'),
    limit: argValue('--limit') ? Number(argValue('--limit')) : 0,
  };

  const rows = buildPlan(dir, options.limit);
  if (rows.length === 0) {
    console.log('Подходящих файлов не найдено.');
    return;
  }

  const duplicated = rows.filter((row) => row.duplicateOf);
  if (duplicated.length > 0) {
    console.error('Отмена: в папке есть документы с одинаковым номером. Устраните дубли и повторите.');
    process.exit(2);
  }

  printPlan(rows, dir, options);

  if (!hasFlag('--apply')) {
    console.log('');
    console.log('Это пробный прогон. Чтобы создать карточки, добавьте --apply.');
    return;
  }

  console.log('');
  console.log('Импорт…');
  await applyPlan(rows, dir, options);
}

main().catch((error) => {
  console.error('[import] ошибка:', error.message);
  process.exit(1);
});
