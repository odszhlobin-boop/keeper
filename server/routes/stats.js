'use strict';

const express = require('express');
const db = require('../lib/db');

const router = express.Router();

/**
 * Сводка для стартового экрана диспетчера:
 * сколько всего документов, сколько истекает, сколько просрочено.
 */
router.get('/stats/summary', async (_req, res, next) => {
  try {
    const [total, validity, files, sections, nearest] = await Promise.all([
      db.queryOne(
        `SELECT COUNT(*) AS CNT FROM DOCUMENTS D
           LEFT JOIN SECTIONS S ON S.ID = D.SECTION_ID
          WHERE D.IS_DELETED = 0 AND (S.IS_HIDDEN = 0 OR S.IS_HIDDEN IS NULL)`
      ),
      db.queryOne(
        `SELECT
           SUM(CASE WHEN D.IS_CANCELLED = 1 THEN 1 ELSE 0 END) AS CANCELLED,
           SUM(CASE WHEN D.IS_CANCELLED = 0 AND D.VALID_UNTIL IS NOT NULL
                     AND D.VALID_UNTIL < CURRENT_DATE THEN 1 ELSE 0 END) AS EXPIRED,
           SUM(CASE WHEN D.IS_CANCELLED = 0 AND D.VALID_UNTIL >= CURRENT_DATE
                     AND D.VALID_UNTIL <= DATEADD(30 DAY TO CURRENT_DATE) THEN 1 ELSE 0 END) AS EXPIRING,
           SUM(CASE WHEN D.IS_CANCELLED = 0 AND D.VALID_UNTIL IS NULL THEN 1 ELSE 0 END) AS PERPETUAL,
           SUM(CASE WHEN D.IS_CANCELLED = 0 AND D.VALID_UNTIL > DATEADD(30 DAY TO CURRENT_DATE) THEN 1 ELSE 0 END) AS ACTIVE
         FROM DOCUMENTS D
         LEFT JOIN SECTIONS S ON S.ID = D.SECTION_ID
        WHERE D.IS_DELETED = 0 AND (S.IS_HIDDEN = 0 OR S.IS_HIDDEN IS NULL)`
      ),
      db.queryOne(
        'SELECT COUNT(*) AS CNT, COALESCE(SUM(SIZE_BYTES), 0) AS BYTES FROM DOC_FILES WHERE IS_DELETED = 0'
      ),
      db.queryOne('SELECT COUNT(*) AS CNT FROM SECTIONS WHERE IS_ARCHIVED = 0 OR IS_ARCHIVED IS NULL'),
      db.queryOne(
        `SELECT MIN(D.VALID_UNTIL) AS NEAREST FROM DOCUMENTS D
           LEFT JOIN SECTIONS S ON S.ID = D.SECTION_ID
          WHERE D.IS_DELETED = 0 AND D.IS_CANCELLED = 0
            AND D.VALID_UNTIL IS NOT NULL AND D.VALID_UNTIL >= CURRENT_DATE`
      ),
    ]);

    res.json({
      total: Number(total.cnt),
      validity: {
        expired: Number(validity.expired || 0),
        expiring: Number(validity.expiring || 0),
        active: Number(validity.active || 0),
        perpetual: Number(validity.perpetual || 0),
        cancelled: Number(validity.cancelled || 0),
      },
      nearestValidUntil: nearest && nearest.nearest
        ? (nearest.nearest instanceof Date ? nearest.nearest.toISOString().slice(0, 10) : String(nearest.nearest).slice(0, 10))
        : null,
      files: { count: Number(files.cnt), bytes: Number(files.bytes) },
      sections: Number(sections.cnt),
    });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
