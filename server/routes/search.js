'use strict';

const express = require('express');
const db = require('../lib/db');
const v = require('../lib/validate');
const documentsService = require('../lib/documents');

const router = express.Router();

router.get('/search', async (req, res, next) => {
  try {
    const q = v.str(req.query.q, 'q', { max: 300 });
    if (!q || q.length < 2) return res.json({ documents: [], total: 0 });
    const result = await documentsService.listDocuments(
      { q, page: 1, limit: 50 },
      Boolean(req.isAdmin)
    );
    res.json({ documents: result.items, total: result.total });
  } catch (error) {
    next(error);
  }
});

router.get('/search/suggest', async (req, res, next) => {
  try {
    const q = v.str(req.query.q, 'q', { max: 100 });
    if (!q || q.length < 2) return res.json({ documents: [], tags: [], sections: [] });
    const upper = q.toUpperCase();

    const documents = await db.query(
      `SELECT D.ID, D.REG_NUMBER, D.TITLE
         FROM DOCUMENTS D
         LEFT JOIN SECTIONS S ON S.ID = D.SECTION_ID
        WHERE D.IS_DELETED = 0
          AND (S.IS_HIDDEN = 0 OR S.IS_HIDDEN IS NULL)
          AND D.SEARCH_TEXT CONTAINING ?
        ORDER BY D.REG_NUMBER ROWS 5`,
      [upper]
    );

    const tags = await db.query(
      'SELECT ID, NAME FROM TAGS WHERE NORM_NAME CONTAINING ? ORDER BY NAME ROWS 5',
      [upper]
    );

    const sections = await db.query(
      `SELECT ID, NAME FROM SECTIONS
        WHERE UPPER(NAME) CONTAINING ?
          AND (IS_HIDDEN = 0 OR IS_HIDDEN IS NULL)
        ORDER BY SORT_ORDER ROWS 5`,
      [upper]
    );

    res.json({
      documents: documents.map((row) => ({
        id: Number(row.id), regNumber: row.reg_number, title: row.title,
      })),
      tags: tags.map((row) => ({ id: Number(row.id), name: row.name })),
      sections: sections.map((row) => ({ id: Number(row.id), name: row.name })),
    });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
