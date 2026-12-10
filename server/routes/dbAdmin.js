'use strict';

/** Экспорт и импорт базы из админ-режима: только для администратора. */

const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const multer = require('multer');
const Firebird = require('node-firebird');

const adminMode = require('../lib/adminMode');
const audit = require('../lib/audit');
const db = require('../lib/db');
const config = require('../lib/config');
const filesService = require('../lib/files');
const migrator = require('../lib/migrator');
const backup = require('../lib/dbBackup');
const { badRequest } = require('../lib/errors');

const router = express.Router();
const ADMIN = adminMode.requireAdmin;

const upload = multer({
  storage: multer.diskStorage({
    destination: os.tmpdir(),
    filename: (_req, _file, done) => done(null, `keeper-import-${Date.now()}.fbk`),
  }),
  limits: { fileSize: 1024 * 1024 * 1024 },
  fileFilter: (_req, file, done) => {
    if (!/\.fbk$/i.test(file.originalname)) {
      done(badRequest('Нужен файл резервной копии .fbk', { field: 'file' }));
      return;
    }
    done(null, true);
  },
});

/** Скачать резервную копию базы. */
router.get('/admin/db/export', ADMIN, async (req, res, next) => {
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  const temp = path.join(os.tmpdir(), `keeper-backup-${stamp}.fbk`);
  try {
    await backup.backup(temp);
    await audit.writeAudit({ action: 'DB_EXPORT', entity: 'SETTINGS', req });
    res.download(temp, `keeper-backup-${stamp}.fbk`, () => {
      fs.unlink(temp, () => {});
    });
  } catch (error) {
    fs.unlink(temp, () => {});
    next(error);
  }
});

/** Проверить, что восстановленная база — картотека KEEPER. */
function checkDatabase(databasePath) {
  return new Promise((resolve, reject) => {
    Firebird.attach({
      host: config.firebird.host,
      port: config.firebird.port,
      database: databasePath,
      user: config.firebird.user,
      password: config.firebird.password,
      lowercase_keys: true,
      charset: 'UTF8',
    }, (error, connection) => {
      if (error) {
        reject(new Error('Резервная копия не открывается: ' + error.message));
        return;
      }
      connection.query('SELECT COUNT(*) AS CNT FROM DOCUMENTS', (queryError, rows) => {
        connection.detach();
        if (queryError) {
          reject(new Error('Это не база KEEPER: ' + queryError.message));
          return;
        }
        resolve(Number(rows[0].cnt));
      });
    });
  });
}

/**
 * Сверка записей DOC_FILES с диском: база может ссылаться на файлы,
 * которых нет в FILES_ROOT (например, после импорта базы с другого сервера).
 */
async function missingFilesOnDisk() {
  const rows = await db.query(
    'SELECT ID, DOCUMENT_ID, ORIGINAL_NAME, STORED_PATH FROM DOC_FILES WHERE IS_DELETED = 0 ORDER BY ID'
  );
  const missing = [];
  for (const row of rows) {
    if (!fs.existsSync(filesService.absolutePathOf(row.stored_path))) {
      missing.push({
        id: Number(row.id),
        documentId: Number(row.document_id),
        name: String(row.original_name || '').slice(0, 120),
      });
    }
  }
  return { total: rows.length, missing, missingCount: missing.length };
}

/**
 * Проверка целостности файлов: какие записи базы не имеют файла на диске.
 */
router.get('/admin/files/check', ADMIN, async (_req, res, next) => {
  try {
    res.json(await missingFilesOnDisk());
  } catch (error) {
    next(error);
  }
});

/** Загрузить резервную копию и заменить ею текущую базу. */
router.post('/admin/db/import', ADMIN, upload.single('file'), async (req, res, next) => {
  if (!req.file) return next(badRequest('Приложите файл .fbk', { field: 'file' }));
  const fbk = req.file.path;
  const current = config.firebird.database;
  const dir = path.dirname(current);
  const stamp = Date.now();
  const restored = path.join(dir, `keeper-restored-${stamp}.fdb`);
  const previous = `${current}.before-import-${stamp}`;
  let swapped = false;

  try {
    console.log('[db] restore →', restored);
    await backup.restore(fbk, restored);
    const documents = await checkDatabase(restored);
    console.log('[db] восстановлено, документов:', documents);

    // останавливаем пул, отключаем клиентов и подменяем файл
    console.log('[db] останавливаю базу');
    db.destroy();
    await backup.shutdownDatabase();
    console.log('[db] база остановлена');
    fs.renameSync(current, previous);
    fs.renameSync(restored, current);
    swapped = true;
    console.log('[db] файл заменён, включаю');
    // восстановленный файл не был в режиме shutdown — gfix может ответить
    // ошибкой; подключение всё равно откроет базу, поэтому не считаем это сбоем
    try {
      await backup.bringOnline();
    } catch (onlineError) {
      console.warn('[db] online:', onlineError.message);
    }
    console.log('[db] база включена');

    db.createPool();
    await migrator.migrate(() => {});
    const integrity = await missingFilesOnDisk();
    await audit.writeAudit({
      action: 'DB_IMPORT',
      entity: 'SETTINGS',
      payload: { documents, missingFiles: integrity.missingCount },
      req,
    });

    // база могла приехать с другого сервера: предупреждаем о файлах,
    // которые физически остались в FILES_ROOT прежнего сервера
    res.json({
      ok: true,
      documents,
      missingFiles: integrity.missingCount,
      backup: previous,
    });
  } catch (error) {
    // возвращаем прежнюю базу, если подмена уже произошла
    if (swapped) {
      try {
        db.destroy();
        await backup.shutdownDatabase();
        fs.renameSync(current, `${current}.failed-${stamp}`);
        fs.renameSync(previous, current);
        await backup.bringOnline();
        db.createPool();
      } catch (rollbackError) {
        console.error('[db] откат не удался:', rollbackError.message);
      }
    } else {
      db.createPool();
    }
    next(error);
  } finally {
    fs.unlink(fbk, () => {});
    fs.unlink(restored, () => {});
  }
});

module.exports = router;
