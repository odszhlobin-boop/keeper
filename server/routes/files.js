'use strict';

const fs = require('fs');
const express = require('express');
const multer = require('multer');
const db = require('../lib/db');
const v = require('../lib/validate');
const adminMode = require('../lib/adminMode');
const audit = require('../lib/audit');
const filesService = require('../lib/files');
const { extractPdfText } = require('../lib/pdfText');
const documentsService = require('../lib/documents');
const { badRequest, notFound } = require('../lib/errors');

const router = express.Router();
const ADMIN = adminMode.requireAdmin;

function toDto(row) {
  return {
    id: Number(row.id),
    documentId: Number(row.document_id),
    kind: row.kind,
    originalName: row.original_name,
    mime: row.mime,
    sizeBytes: Number(row.size_bytes),
    sha256: row.sha256,
    uploadedAt: row.uploaded_at instanceof Date ? row.uploaded_at.toISOString() : row.uploaded_at,
    isDeleted: Number(row.is_deleted) === 1,
  };
}

router.get('/documents/:id/files', async (req, res, next) => {
  try {
    const id = v.int(req.params.id, 'id', { required: true });
    const rows = await db.query(
      `SELECT * FROM DOC_FILES WHERE DOCUMENT_ID = ? AND IS_DELETED = 0
        ORDER BY CASE KIND WHEN 'MAIN' THEN 0 ELSE 1 END, UPLOADED_AT DESC`,
      [id]
    );
    res.json(rows.map(toDto));
  } catch (error) {
    next(error);
  }
});

router.post('/files', ADMIN, filesService.upload.single('file'), filesService.fixUploadName, async (req, res, next) => {
  const tempPath = req.file ? req.file.path : null;
  try {
    if (!req.file) throw badRequest('Файл не передан', { field: 'file' });

    const documentId = v.int(req.body.documentId, 'documentId', { required: true });
    const kind = v.oneOf(req.body.kind, 'kind', ['MAIN', 'APP', 'OTHER'], 'MAIN');

    const document = await db.queryOne('SELECT ID, IS_DELETED FROM DOCUMENTS WHERE ID = ?', [documentId]);
    if (!document) throw notFound('Документ не найден');
    if (Number(document.is_deleted) === 1) throw badRequest('Документ в корзине');

    const stored = await filesService.storeUpload(tempPath, req.file.originalname);

    const inserted = await db.queryOne(
      `INSERT INTO DOC_FILES (DOCUMENT_ID, KIND, ORIGINAL_NAME, STORED_PATH, MIME, SIZE_BYTES, SHA256)
       VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING ID`,
      [documentId, kind, req.file.originalname.slice(0, 255), stored.storedPath,
        stored.mime, stored.sizeBytes, stored.sha256]
    );

    await audit.writeAudit({
      action: 'UPLOAD_FILE', entity: 'FILE', entityId: Number(inserted.id), documentId,
      payload: { name: req.file.originalname, size: stored.sizeBytes, sha256: stored.sha256 }, req,
    });

    // текстовый слой — только для PDF; для остальных форматов пропускаем
    if (String(req.file.originalname).toLowerCase().endsWith('.pdf')) {
      const extraction = await extractPdfText(stored.absolutePath);
      const existing = await db.queryOne('SELECT CHAR_COUNT FROM DOC_TEXT WHERE DOCUMENT_ID = ?', [documentId]);
      if (!existing || Number(existing.char_count) === 0 || extraction.chars > 0) {
        await documentsService.saveDocumentText(documentId, extraction);
      }
    }

    // имя вложения участвует в поиске
    await documentsService.rebuildSearchText(documentId);

    const row = await db.queryOne('SELECT * FROM DOC_FILES WHERE ID = ?', [Number(inserted.id)]);
    res.status(201).json(toDto(row));
  } catch (error) {
    if (tempPath && fs.existsSync(tempPath)) {
      try { fs.unlinkSync(tempPath); } catch (cleanupError) { /* уже удалён */ }
    }
    if (error instanceof multer.MulterError) {
      return next(badRequest(
        error.code === 'LIMIT_FILE_SIZE'
          ? 'Файл больше допустимого размера'
          : 'Ошибка загрузки файла: ' + error.message
      ));
    }
    next(error);
  }
});

/**
 * Выдача файла. По умолчанию — inline: диспетчер открывает документ
 * в браузере одним кликом. С ?download=1 — сохранение на диск.
 */
/** Поиск по тексту документа, к которому относится файл (для просмотрщика). */
router.get('/files/:id/find', async (req, res, next) => {
  try {
    const id = v.int(req.params.id, 'id', { required: true });
    const q = v.str(req.query.q, 'q', { required: true, max: 300 });
    const row = await db.queryOne(
      'SELECT DOCUMENT_ID FROM DOC_FILES WHERE ID = ? AND IS_DELETED = 0',
      [id]
    );
    if (!row) throw notFound('Файл не найден');
    res.json(await documentsService.findInDocument(Number(row.document_id), q));
  } catch (error) {
    next(error);
  }
});

router.get('/files/:id', async (req, res, next) => {
  try {
    const id = v.int(req.params.id, 'id', { required: true });
    const row = await db.queryOne('SELECT * FROM DOC_FILES WHERE ID = ? AND IS_DELETED = 0', [id]);
    if (!row) throw notFound('Файл не найден');

    const absolute = filesService.absolutePathOf(row.stored_path);
    if (!fs.existsSync(absolute)) throw notFound('Файл отсутствует на диске');

    const stats = fs.statSync(absolute);
    const encoded = encodeURIComponent(row.original_name);
    const disposition = String(req.query.download || '') === '1' ? 'attachment' : 'inline';
    const etag = row.sha256 ? `"${row.sha256}"` : null;

    // условный запрос: содержимое по адресу неизменно, достаточно сверить ETag
    if (etag && req.headers['if-none-match'] === etag) {
      res.status(304).end();
      return;
    }

    res.setHeader('Content-Type', row.mime || 'application/octet-stream');
    res.setHeader('Content-Length', String(stats.size));
    res.setHeader('Content-Disposition', `${disposition}; filename*=UTF-8''${encoded}`);
    // файл неизменяем: у него свой ID, содержимое по этому адресу не меняется —
    // браузер может держать копию и не перекачивать при повторном открытии
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    if (etag) res.setHeader('ETag', etag);

    fs.createReadStream(absolute).pipe(res);
  } catch (error) {
    next(error);
  }
});

router.delete('/files/:id', ADMIN, async (req, res, next) => {
  try {
    const id = v.int(req.params.id, 'id', { required: true });
    const row = await db.queryOne('SELECT * FROM DOC_FILES WHERE ID = ?', [id]);
    if (!row) throw notFound('Файл не найден');

    await db.execute('UPDATE DOC_FILES SET IS_DELETED = 1 WHERE ID = ?', [id]);
    await documentsService.rebuildSearchText(Number(row.document_id));
    await audit.writeAudit({
      action: 'DELETE_FILE', entity: 'FILE', entityId: id,
      documentId: Number(row.document_id), payload: { name: row.original_name }, req,
    });
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
