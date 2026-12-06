'use strict';

/**
 * Заполнение DOC_TEXT_PAGES — постраничного текста, по которому поиск
 * показывает страницу и просмотрщик открывает документ на нужном месте.
 *
 *   node server/scripts/rebuild-text-pages.js
 *
 * Читает PDF из хранилища заново (unpdf), пишет страницы и обновляет сводный
 * текст. Занимает несколько минут на корпусе в несколько тысяч страниц.
 */

const db = require('../lib/db');
const config = require('../lib/config');
const filesService = require('../lib/files');
const documentsService = require('../lib/documents');
const { extractPdfText } = require('../lib/pdfText');

(async () => {
  const rows = await db.query(
    `SELECT D.ID, D.REG_NUMBER, F.STORED_PATH
       FROM DOCUMENTS D
       JOIN DOC_FILES F ON F.DOCUMENT_ID = D.ID AND F.IS_DELETED = 0 AND F.KIND = 'MAIN'
      WHERE D.IS_DELETED = 0
      ORDER BY D.ID`
  );
  console.log(`[pages] документов с основным файлом: ${rows.length}`);

  let done = 0;
  let pages = 0;
  for (const row of rows) {
    const absolute = filesService.absolutePathOf(row.stored_path);
    try {
      const extraction = await extractPdfText(absolute);
      if (!extraction.pageTexts || extraction.pageTexts.length === 0) {
        console.log(`  · ${row.reg_number || row.id}: текста нет (скан или не PDF)`);
        continue;
      }
      await documentsService.saveDocumentText(Number(row.id), extraction);
      done += 1;
      pages += extraction.pageTexts.length;
      console.log(`  + ${row.reg_number || row.id}: ${extraction.pageTexts.length} стр.`);
    } catch (error) {
      console.error(`  ! ${row.reg_number || row.id}: ${error.message}`);
    }
  }

  console.log(`[pages] готово: ${done} документов, ${pages} страниц, хранилище ${config.files.root}`);
  process.exit(0);
})().catch((error) => {
  console.error('[pages] ОШИБКА:', error.message);
  process.exit(1);
});
