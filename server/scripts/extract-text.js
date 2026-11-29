'use strict';

/**
 * Извлечение текстового слоя из PDF для всех (или выбранных) документов.
 *
 *   node server/scripts/extract-text.js --all
 *   node server/scripts/extract-text.js --id 12
 *   node server/scripts/extract-text.js --all --force     # пересчитать и непустые
 *
 * Сканы без текстового слоя дают 0 символов — это ожидаемо и означает, что
 * документ требует OCR. Скрипт печатает сводку: сколько документов с текстом,
 * сколько сканов, сколько страниц всего.
 */

const path = require('path');

require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const db = require('../lib/db');
const filesService = require('../lib/files');
const documentsService = require('../lib/documents');
const { extractPdfText } = require('../lib/pdfText');

function argValue(name) {
  const index = process.argv.indexOf(name);
  return index > -1 ? process.argv[index + 1] : null;
}

async function main() {
  const singleId = argValue('--id');
  const all = process.argv.includes('--all');
  const force = process.argv.includes('--force');

  if (!singleId && !all) {
    console.error('Укажите --all или --id <номер документа>');
    process.exit(1);
  }

  await db.testConnection();

  const rows = singleId
    ? await db.query(
      `SELECT D.ID, D.REG_NUMBER, F.STORED_PATH, F.ORIGINAL_NAME
         FROM DOCUMENTS D
         JOIN DOC_FILES F ON F.DOCUMENT_ID = D.ID AND F.IS_DELETED = 0
        WHERE D.ID = ? AND D.IS_DELETED = 0
        ORDER BY CASE F.KIND WHEN 'MAIN' THEN 0 ELSE 1 END ROWS 1`,
      [Number(singleId)]
    )
    : await db.query(
      `SELECT D.ID, D.REG_NUMBER, F.STORED_PATH, F.ORIGINAL_NAME
         FROM DOCUMENTS D
         JOIN DOC_FILES F ON F.DOCUMENT_ID = D.ID AND F.IS_DELETED = 0
        WHERE D.IS_DELETED = 0
        ORDER BY D.ID, CASE F.KIND WHEN 'MAIN' THEN 0 ELSE 1 END`
    );

  const seen = new Set();
  const summary = { documents: 0, withText: 0, scans: 0, skipped: 0, failed: 0, pages: 0, chars: 0 };

  for (const row of rows) {
    const id = Number(row.id);
    if (seen.has(id)) continue;
    seen.add(id);

    if (!String(row.original_name || '').toLowerCase().endsWith('.pdf')) {
      summary.skipped += 1;
      continue;
    }

    try {
      if (!force) {
        const existing = await db.queryOne('SELECT CHAR_COUNT FROM DOC_TEXT WHERE DOCUMENT_ID = ?', [id]);
        if (existing && Number(existing.char_count) > 0) {
          summary.documents += 1;
          summary.withText += 1;
          summary.pages += 0;
          summary.chars += Number(existing.char_count);
          continue;
        }
      }

      const absolute = filesService.absolutePathOf(row.stored_path);
      const extraction = await extractPdfText(absolute);
      await documentsService.saveDocumentText(id, extraction);

      summary.documents += 1;
      summary.pages += extraction.pages;
      summary.chars += extraction.chars;
      if (extraction.chars > 0) summary.withText += 1;
      else summary.scans += 1;

      const mark = extraction.chars > 0 ? '+' : '·';
      console.log(`  ${mark} ${row.reg_number}: ${extraction.chars} симв. / ${extraction.pages} стр.`);
    } catch (error) {
      summary.failed += 1;
      console.error(`  ! ${row.reg_number}: ${error.message}`);
    }
  }

  console.log('');
  console.log('='.repeat(60));
  console.log(`Документов обработано: ${summary.documents}`);
  console.log(`с текстовым слоем: ${summary.withText}`);
  console.log(`сканы (нужен OCR): ${summary.scans}`);
  console.log(`пропущено (не PDF): ${summary.skipped}`);
  console.log(`ошибок: ${summary.failed}`);
  console.log(`символов извлечено: ${summary.chars}`);
  console.log('='.repeat(60));

  db.destroy();
  process.exit(0);
}

main().catch((error) => {
  console.error('[extract-text] ошибка:', error.message);
  process.exit(1);
});
