'use strict';

/**
 * Пересборка денормализованного поискового поля SEARCH_TEXT.
 *
 *   node server/scripts/rebuild-search-text.js
 *
 * Нужна после изменения правил нормализации (например, «ё» → «е»): старые
 * значения остаются с прежним написанием и перестают находиться.
 */

const db = require('../lib/db');
const documentsService = require('../lib/documents');

(async () => {
  const rows = await db.query('SELECT ID, REG_NUMBER, TITLE FROM DOCUMENTS WHERE IS_DELETED = 0 ORDER BY ID');
  console.log(`[search] документов: ${rows.length}`);

  let done = 0;
  for (const row of rows) {
    try {
      await documentsService.rebuildSearchText(Number(row.id));
      done += 1;
    } catch (error) {
      console.error(`  ! ${row.reg_number || row.id}: ${error.message}`);
    }
  }

  console.log(`[search] пересобрано: ${done} из ${rows.length}`);
  process.exit(0);
})().catch((error) => {
  console.error('[search] ОШИБКА:', error.message);
  process.exit(1);
});
