'use strict';

const express = require('express');
const db = require('../lib/db');
const v = require('../lib/validate');
const adminMode = require('../lib/adminMode');
const audit = require('../lib/audit');
const filesService = require('../lib/files');
const { extractPdfText } = require('../lib/pdfText');
const documentsService = require('../lib/documents');
const { badRequest, notFound, conflict, ruleViolation } = require('../lib/errors');

const router = express.Router();
const ADMIN = adminMode.requireAdmin;

/** Принимает multipart для поля file и JSON для остального. */
const maybeFile = [filesService.upload.single('file'), filesService.fixUploadName];

async function assertSection(sectionId) {
  const section = await db.queryOne('SELECT ID FROM SECTIONS WHERE ID = ?', [sectionId]);
  if (!section) throw badRequest('Раздел не найден', { field: 'sectionId' });
}

async function regNumberTaken(regNumber, excludeId) {
  const row = await db.queryOne(
    'SELECT ID FROM DOCUMENTS WHERE UPPER(REG_NUMBER) = UPPER(?)' + (excludeId ? ' AND ID <> ?' : ''),
    excludeId ? [regNumber, excludeId] : [regNumber]
  );
  return row ? Number(row.id) : null;
}

async function ensureTags(tagIds) {
  for (const tagId of tagIds) {
    const row = await db.queryOne('SELECT ID FROM TAGS WHERE ID = ?', [tagId]);
    if (!row) throw badRequest(`Тег ${tagId} не найден`, { field: 'tagIds' });
  }
}

async function replaceTags(documentId, tagIds) {
  await db.execute('DELETE FROM DOC_TAGS WHERE DOCUMENT_ID = ?', [documentId]);
  for (const tagId of tagIds) {
    await db.execute('INSERT INTO DOC_TAGS (DOCUMENT_ID, TAG_ID) VALUES (?, ?)', [documentId, tagId]);
  }
}

function assertDates(effectiveDate, validUntil) {
  if (effectiveDate && validUntil && validUntil < effectiveDate) {
    throw badRequest('Срок действия не может быть раньше даты введения в действие', { field: 'validUntil' });
  }
}

function cleanupTemp(file) {
  if (!file || !file.path) return;
  try {
    const fs = require('fs');
    if (fs.existsSync(file.path)) fs.unlinkSync(file.path);
  } catch (error) {
    /* уже удалён */
  }
}

// ---------------------------------------------------------------- чтение
router.get('/documents', async (req, res, next) => {
  try {
    const query = buildQuery(req.query);
    const result = await documentsService.listDocuments(query, Boolean(req.isAdmin));
    res.setHeader('X-Total-Count', String(result.total));
    res.json(result.items);
  } catch (error) {
    next(error);
  }
});

router.get('/documents/checkRegNumber', async (req, res, next) => {
  try {
    const regNumber = v.str(req.query.regNumber, 'regNumber', { required: true, max: 50 });
    const excludeId = v.int(req.query.excludeId, 'excludeId');
    const takenBy = await regNumberTaken(regNumber, excludeId);
    res.json({ available: takenBy === null, takenBy });
  } catch (error) {
    next(error);
  }
});

/** Очередь контроля сроков: истёкшие, истекающие, ближайшие. */
router.get('/documents/expiring', async (req, res, next) => {
  try {
    const window = Math.min(365, v.int(req.query.window, 'window') || 90);
    res.json(await documentsService.validityQueue(window));
  } catch (error) {
    next(error);
  }
});

router.get('/documents/:id', async (req, res, next) => {
  try {
    const id = v.int(req.params.id, 'id', { required: true });
    const document = await documentsService.getDocument(id);
    if (!document) throw notFound('Документ не найден');
    document.text = await documentsService.documentTextPreview(id);
    res.json(document);
  } catch (error) {
    next(error);
  }
});

router.get('/documents/:id/history', async (req, res, next) => {
  try {
    const id = v.int(req.params.id, 'id', { required: true });
    const rows = await db.query(
      `SELECT ID, AT_TS, IP, IS_ADMIN, ACT, ENTITY, ENTITY_ID, PAYLOAD
         FROM AUDIT_LOG WHERE DOCUMENT_ID = ? ORDER BY AT_TS DESC ROWS 200`,
      [id]
    );
    res.json(rows.map(audit.toDto));
  } catch (error) {
    next(error);
  }
});

// ---------------------------------------------------------------- создание
router.post('/documents', ADMIN, maybeFile, async (req, res, next) => {
  try {
    const body = req.body || {};
    const regNumber = v.str(body.regNumber, 'regNumber', { required: true, max: 50 });
    const title = v.str(body.title, 'title', { required: true, max: 500 });
    const annotation = v.str(body.annotation, 'annotation', { max: 4000 });
    const sectionId = v.int(body.sectionId, 'sectionId', { required: true });
    const docDate = v.date(body.docDate, 'docDate');
    const effectiveDate = v.date(body.effectiveDate, 'effectiveDate');
    const validUntil = v.date(body.validUntil, 'validUntil');
    const keywords = v.str(body.keywords, 'keywords', { max: 1000 });
    const notes = v.str(body.notes, 'notes', { max: 2000 });
    const tagIds = v.idList(body.tagIds, 'tagIds');

    assertDates(effectiveDate, validUntil);
    await assertSection(sectionId);
    await ensureTags(tagIds);

    const takenBy = await regNumberTaken(regNumber);
    if (takenBy !== null) {
      const existing = await db.queryOne('SELECT ID, REG_NUMBER, TITLE FROM DOCUMENTS WHERE ID = ?', [takenBy]);
      throw conflict('Регистрационный номер уже занят', {
        field: 'regNumber',
        existing: { id: takenBy, regNumber: existing.reg_number, title: existing.title },
      });
    }

    const inserted = await db.queryOne(
      `INSERT INTO DOCUMENTS (REG_NUMBER, TITLE, ANNOTATION, SECTION_ID,
                              DOC_DATE, EFFECTIVE_DATE, VALID_UNTIL, KEYWORDS, NOTES)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING ID`,
      [regNumber, title, annotation, sectionId, docDate, effectiveDate, validUntil, keywords, notes]
    );
    const documentId = Number(inserted.id);

    if (tagIds.length > 0) await replaceTags(documentId, tagIds);

    if (req.file) {
      await attachFile(documentId, req.file, 'MAIN');
      await extractDocumentText(documentId);
    }

    await documentsService.rebuildSearchText(documentId);
    await audit.writeAudit({
      action: 'CREATE_DOCUMENT', entity: 'DOCUMENT', entityId: documentId, documentId,
      payload: { regNumber, title, validUntil }, req,
    });

    res.status(201).json(await documentsService.getDocument(documentId));
  } catch (error) {
    cleanupTemp(req.file);
    next(error);
  }
});

// ---------------------------------------------------------------- изменение
router.patch('/documents/:id', ADMIN, async (req, res, next) => {
  try {
    const id = v.int(req.params.id, 'id', { required: true });
    const body = req.body || {};
    const rowVersion = v.int(body.rowVersion, 'rowVersion', { required: true });

    const current = await db.queryOne('SELECT * FROM DOCUMENTS WHERE ID = ?', [id]);
    if (!current) throw notFound('Документ не найден');
    if (Number(current.row_version) !== rowVersion) {
      throw conflict('Документ изменён другим пользователем', {
        current: { rowVersion: Number(current.row_version) },
      });
    }

    const fields = [];
    const params = [];
    const push = (column, value) => {
      if (value === undefined) return;
      fields.push(`${column} = ?`);
      params.push(value);
    };

    if (body.regNumber !== undefined) {
      const regNumber = v.str(body.regNumber, 'regNumber', { required: true, max: 50 });
      const takenBy = await regNumberTaken(regNumber, id);
      if (takenBy !== null) {
        const existing = await db.queryOne('SELECT ID, REG_NUMBER, TITLE FROM DOCUMENTS WHERE ID = ?', [takenBy]);
        throw conflict('Регистрационный номер уже занят', {
          field: 'regNumber',
          existing: { id: takenBy, regNumber: existing.reg_number, title: existing.title },
        });
      }
      push('REG_NUMBER', regNumber);
    }
    if (body.title !== undefined) push('TITLE', v.str(body.title, 'title', { required: true, max: 500 }));
    if (body.annotation !== undefined) push('ANNOTATION', v.str(body.annotation, 'annotation', { max: 4000 }));
    if (body.sectionId !== undefined) {
      const sectionId = v.int(body.sectionId, 'sectionId', { required: true });
      await assertSection(sectionId);
      push('SECTION_ID', sectionId);
    }
    if (body.docDate !== undefined) push('DOC_DATE', v.date(body.docDate, 'docDate'));
    if (body.effectiveDate !== undefined) push('EFFECTIVE_DATE', v.date(body.effectiveDate, 'effectiveDate'));
    if (body.validUntil !== undefined) push('VALID_UNTIL', v.date(body.validUntil, 'validUntil'));
    if (body.keywords !== undefined) push('KEYWORDS', v.str(body.keywords, 'keywords', { max: 1000 }));
    if (body.notes !== undefined) push('NOTES', v.str(body.notes, 'notes', { max: 2000 }));

    const nextEffective = body.effectiveDate !== undefined
      ? v.date(body.effectiveDate, 'effectiveDate')
      : documentsService.toISODate(current.effective_date);
    const nextValid = body.validUntil !== undefined
      ? v.date(body.validUntil, 'validUntil')
      : documentsService.toISODate(current.valid_until);
    assertDates(nextEffective, nextValid);

    if (fields.length > 0) {
      await db.execute(
        `UPDATE DOCUMENTS SET ${fields.join(', ')}, ROW_VERSION = ROW_VERSION + 1, UPDATED_AT = CURRENT_TIMESTAMP
          WHERE ID = ? AND ROW_VERSION = ?`,
        [...params, id, rowVersion]
      );
      const after = await db.queryOne('SELECT ROW_VERSION FROM DOCUMENTS WHERE ID = ?', [id]);
      if (Number(after.row_version) !== rowVersion + 1) {
        throw conflict('Документ изменён другим пользователем', {
          current: { rowVersion: Number(after.row_version) },
        });
      }
    }

    if (body.tagIds !== undefined) {
      const tagIds = v.idList(body.tagIds, 'tagIds');
      await ensureTags(tagIds);
      await replaceTags(id, tagIds);
    }

    await documentsService.rebuildSearchText(id);
    await audit.writeAudit({
      action: 'UPDATE_DOCUMENT', entity: 'DOCUMENT', entityId: id, documentId: id,
      payload: { fields: fields.length }, req,
    });

    res.json(await documentsService.getDocument(id));
  } catch (error) {
    next(error);
  }
});

// ---------------------------------------------------------------- срок действия
/**
 * Продление срока. Принимает multipart: поля validUntil / note и файл file —
 * скан основания продления (PDF), он попадает в карточку документа.
 */
router.post('/documents/:id/validity', ADMIN, maybeFile, async (req, res, next) => {
  try {
    const id = v.int(req.params.id, 'id', { required: true });
    const body = req.body || {};
    const validUntil = v.date(body.validUntil, 'validUntil');
    const note = v.str(body.note, 'note', { max: 1000 });

    const current = await db.queryOne('SELECT * FROM DOCUMENTS WHERE ID = ?', [id]);
    if (!current) throw notFound('Документ не найден');
    if (Number(current.is_deleted) === 1) throw ruleViolation('Документ в корзине');

    if (req.file) {
      const name = String(req.file.originalname || '').toLowerCase();
      if (!name.endsWith('.pdf')) {
        throw badRequest('Приложите скан в формате PDF', { field: 'file' });
      }
    }

    if (validUntil) {
      assertDates(documentsService.toISODate(current.effective_date), validUntil);
    }

    const previousValid = documentsService.toISODate(current.valid_until);

    await db.execute(
      `UPDATE DOCUMENTS SET VALID_UNTIL = ?, IS_CANCELLED = 0,
              UPDATED_AT = CURRENT_TIMESTAMP, ROW_VERSION = ROW_VERSION + 1
        WHERE ID = ?`,
      [validUntil, id]
    );

    let attached = null;
    if (req.file) {
      attached = await attachFile(id, req.file, 'VALIDITY');
    }

    await audit.writeAudit({
      action: 'SET_VALIDITY', entity: 'DOCUMENT', entityId: id, documentId: id,
      payload: { from: previousValid, to: validUntil, note, file: attached ? attached.originalName : null }, req,
    });

    res.json(await documentsService.getDocument(id));
  } catch (error) {
    cleanupTemp(req.file);
    next(error);
  }
});

/** Досрочное снятие документа с действия. */
router.post('/documents/:id/cancel', ADMIN, async (req, res, next) => {
  try {
    const id = v.int(req.params.id, 'id', { required: true });
    const reason = v.str(req.body.reason, 'reason', { max: 1000 });
    if (!reason) throw badRequest('Укажите причину снятия', { field: 'reason' });

    const current = await db.queryOne('SELECT ID, IS_CANCELLED FROM DOCUMENTS WHERE ID = ?', [id]);
    if (!current) throw notFound('Документ не найден');
    if (Number(current.is_cancelled) === 1) throw ruleViolation('Документ уже снят с действия');

    await db.execute(
      'UPDATE DOCUMENTS SET IS_CANCELLED = 1, UPDATED_AT = CURRENT_TIMESTAMP, ROW_VERSION = ROW_VERSION + 1 WHERE ID = ?',
      [id]
    );
    await audit.writeAudit({
      action: 'CANCEL_DOCUMENT', entity: 'DOCUMENT', entityId: id, documentId: id,
      payload: { reason }, req,
    });
    res.json(await documentsService.getDocument(id));
  } catch (error) {
    next(error);
  }
});

router.post('/documents/:id/reinstate', ADMIN, async (req, res, next) => {
  try {
    const id = v.int(req.params.id, 'id', { required: true });
    const current = await db.queryOne('SELECT ID FROM DOCUMENTS WHERE ID = ?', [id]);
    if (!current) throw notFound('Документ не найден');
    await db.execute(
      'UPDATE DOCUMENTS SET IS_CANCELLED = 0, UPDATED_AT = CURRENT_TIMESTAMP, ROW_VERSION = ROW_VERSION + 1 WHERE ID = ?',
      [id]
    );
    await audit.writeAudit({
      action: 'REINSTATE_DOCUMENT', entity: 'DOCUMENT', entityId: id, documentId: id, req,
    });
    res.json(await documentsService.getDocument(id));
  } catch (error) {
    next(error);
  }
});

// ---------------------------------------------------------------- корзина
/** Повторное извлечение текста (например, после OCR). */
router.post('/documents/:id/extract-text', ADMIN, async (req, res, next) => {
  try {
    const id = v.int(req.params.id, 'id', { required: true });
    const current = await db.queryOne('SELECT ID FROM DOCUMENTS WHERE ID = ?', [id]);
    if (!current) throw notFound('Документ не найден');
    const result = await extractDocumentText(id);
    res.json({ pages: result.pages, chars: result.chars, empty: result.empty, error: result.error || null });
  } catch (error) {
    next(error);
  }
});

router.delete('/documents/:id', ADMIN, async (req, res, next) => {
  try {
    const id = v.int(req.params.id, 'id', { required: true });
    const current = await db.queryOne('SELECT ID FROM DOCUMENTS WHERE ID = ?', [id]);
    if (!current) throw notFound('Документ не найден');
    await db.execute(
      'UPDATE DOCUMENTS SET IS_DELETED = 1, UPDATED_AT = CURRENT_TIMESTAMP, ROW_VERSION = ROW_VERSION + 1 WHERE ID = ?',
      [id]
    );
    await audit.writeAudit({ action: 'TRASH_DOCUMENT', entity: 'DOCUMENT', entityId: id, documentId: id, req });
    res.json({ ok: true, isDeleted: true });
  } catch (error) {
    next(error);
  }
});

router.post('/documents/:id/restore', ADMIN, async (req, res, next) => {
  try {
    const id = v.int(req.params.id, 'id', { required: true });
    const current = await db.queryOne('SELECT ID FROM DOCUMENTS WHERE ID = ?', [id]);
    if (!current) throw notFound('Документ не найден');
    await db.execute(
      'UPDATE DOCUMENTS SET IS_DELETED = 0, UPDATED_AT = CURRENT_TIMESTAMP, ROW_VERSION = ROW_VERSION + 1 WHERE ID = ?',
      [id]
    );
    await audit.writeAudit({ action: 'RESTORE_DOCUMENT', entity: 'DOCUMENT', entityId: id, documentId: id, req });
    res.json(await documentsService.getDocument(id));
  } catch (error) {
    next(error);
  }
});

router.delete('/documents/:id/purge', ADMIN, async (req, res, next) => {
  try {
    const id = v.int(req.params.id, 'id', { required: true });
    const current = await db.queryOne('SELECT ID, REG_NUMBER FROM DOCUMENTS WHERE ID = ?', [id]);
    if (!current) throw notFound('Документ не найден');

    const files = await db.query('SELECT ID, STORED_PATH FROM DOC_FILES WHERE DOCUMENT_ID = ?', [id]);
    for (const file of files) filesService.removeStored(file.stored_path);

    await db.execute('DELETE FROM DOCUMENTS WHERE ID = ?', [id]);
    await audit.writeAudit({
      action: 'PURGE_DOCUMENT', entity: 'DOCUMENT', entityId: id,
      payload: { regNumber: current.reg_number, files: files.length }, req,
    });
    res.json({ ok: true, purged: true });
  } catch (error) {
    next(error);
  }
});

// ---------------------------------------------------------------- помощники
/**
 * Извлекает текстовый слой из основного PDF документа и сохраняет его.
 * Сканы дают 0 символов — это нормальный результат, повод для OCR.
 */
async function extractDocumentText(documentId, log = false) {
  try {
    const file = await db.queryOne(
      `SELECT ID, STORED_PATH, ORIGINAL_NAME FROM DOC_FILES
        WHERE DOCUMENT_ID = ? AND IS_DELETED = 0
        ORDER BY CASE KIND WHEN 'MAIN' THEN 0 WHEN 'VALIDITY' THEN 2 ELSE 1 END, ID
        ROWS 1`,
      [documentId]
    );
    if (!file) return { pages: 0, chars: 0, empty: true, error: 'нет файлов' };
    if (!String(file.original_name || '').toLowerCase().endsWith('.pdf')) {
      return { pages: 0, chars: 0, empty: true, error: 'не PDF' };
    }

    const extraction = await extractPdfText(filesService.absolutePathOf(file.stored_path));
    await documentsService.saveDocumentText(documentId, extraction);
    await audit.writeAudit({
      action: 'EXTRACT_TEXT', entity: 'DOCUMENT', entityId: documentId, documentId,
      payload: { chars: extraction.chars, pages: extraction.pages, empty: extraction.empty },
    });
    if (log) console.log(`  текст: ${extraction.chars} симв. / ${extraction.pages} стр.`);
    return extraction;
  } catch (error) {
    return { pages: 0, chars: 0, empty: true, error: error.message };
  }
}
async function attachFile(documentId, file, kind) {
  const stored = await filesService.storeUpload(file.path, file.originalname);
  await db.execute(
    `INSERT INTO DOC_FILES (DOCUMENT_ID, KIND, ORIGINAL_NAME, STORED_PATH, MIME, SIZE_BYTES, SHA256)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [documentId, kind, String(file.originalname).slice(0, 255), stored.storedPath,
      stored.mime, stored.sizeBytes, stored.sha256]
  );
  return { originalName: file.originalname, sizeBytes: stored.sizeBytes };
}

function buildQuery(source) {
  return {
    q: v.str(source.q, 'q', { max: 300 }),
    validity: v.oneOf(source.validity, 'validity', ['expired', 'expiring', 'active', 'perpetual', 'cancelled']),
    sectionId: v.int(source.sectionId, 'sectionId'),
    tagIds: v.idList(source.tagIds, 'tagIds'),
    docDateFrom: v.date(source.docDateFrom, 'docDateFrom'),
    docDateTo: v.date(source.docDateTo, 'docDateTo'),
    archive: v.flag(source.archive),
    trash: v.flag(source.trash),
    sort: source.sort,
    order: source.order,
    page: v.int(source._page, '_page') || 1,
    limit: v.int(source._limit, '_limit') || 50,
  };
}

module.exports = router;
