'use strict';

const express = require('express');
const pkg = require('../../package.json');
const db = require('../lib/db');
const audit = require('../lib/audit');
const documentsService = require('../lib/documents');
const { buildRegistryWorkbook } = require('../lib/excel');


const router = express.Router();

function stamp() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}`;
}

router.get('/export/documents.xlsx', async (req, res, next) => {
  try {
    const filters = {
      q: req.query.q,
      validity: req.query.validity,
      sectionId: req.query.sectionId ? Number(req.query.sectionId) : null,
      archive: req.query.archive,
      trash: req.query.trash,
    };
    const query = { ...filters, limit: 50000, page: 1 };
    if (filters.sectionId) {
      const section = await db.queryOne('SELECT PATH FROM SECTIONS WHERE ID = ?', [filters.sectionId]);
      if (section) query.sectionPath = section.path;
    }
    const items = await documentsService.loadForExport(query, Boolean(req.isAdmin), 50000);

    const generatedAt = new Date().toLocaleString('ru-RU');
    const workbook = await buildRegistryWorkbook(items, filters, {
      orgName: 'KEEPER',
      generatedAt,
      user: req.isAdmin ? 'администратор' : 'читатель',
      version: pkg.version,
    });

    await audit.writeAudit({
      action: 'EXPORT_REGISTRY',
      entity: 'DOCUMENT',
      payload: { rows: items.length, filters },
      req,
    });

    const fileName = `Реестр_документов_${stamp()}.xlsx`;
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="registry.xlsx"; filename*=UTF-8''${encodeURIComponent(fileName)}`
    );
    res.setHeader('Cache-Control', 'no-store');

    await workbook.xlsx.write(res);
    res.end();
  } catch (error) {
    if (res.headersSent) {
      console.error('[export] поток прерван:', error.message);
      res.end();
      return;
    }
    next(error);
  }
});

module.exports = router;
