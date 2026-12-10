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
    filename: (_req, file, done) => {
      const ext = /\.fbk$/i.test(file.originalname) ? '.fbk' : '.zip';
      done(null, `keeper-import-${Date.now()}${ext}`);
    },
  }),
  // полный архив содержит базу и все документы — лимит щедрый
  limits: { fileSize: 4 * 1024 * 1024 * 1024 },
  fileFilter: (_req, file, done) => {
    if (!/\.(fbk|zip)$/i.test(file.originalname)) {
      done(badRequest('Нужен полный архив .zip или резервная копия .fbk', { field: 'file' }));
      return;
    }
    done(null, true);
  },
});

/** Рекурсивное копирование каталога; возвращает число скопированных файлов. */
function copyTree(src, dst) {
  let copied = 0;
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, entry.name);
    const to = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      copied += copyTree(from, to);
    } else {
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(from, to);
      copied += 1;
    }
  }
  return copied;
}

/** Скачать резервную копию базы. */
router.get('/admin/db/export', ADMIN, async (req, res, next) => {
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  const temp = path.join(os.tmpdir(), `keeper-backup-${stamp}.fbk`);
  try {
    await backup.backup(temp);
    await audit.writeAudit({ action: 'DB_EXPORT', entity: 'SETTINGS', payload: { mode: 'fbk' }, req });
    res.download(temp, `keeper-backup-${stamp}.fbk`, () => {
      fs.unlink(temp, () => {});
    });
  } catch (error) {
    fs.unlink(temp, () => {});
    next(error);
  }
});

/**
 * Полный пакет переноса: один zip с базой (.fbk) и всеми файлами документов.
 * Именно его нужно переносить на другой компьютер — карточки откроются сразу.
 */
router.get('/admin/db/export/full', ADMIN, async (req, res, next) => {
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'keeper-full-'));
  const fbk = path.join(workDir, 'database.fbk');
  const manifestPath = path.join(workDir, 'manifest.json');
  const archive = path.join(os.tmpdir(), `keeper-full-backup-${stamp}.zip`);
  try {
    await backup.backup(fbk);

    const documentsRow = await db.queryOne('SELECT COUNT(*) AS CNT FROM DOCUMENTS WHERE IS_DELETED = 0');
    const filesRow = await db.queryOne('SELECT COUNT(*) AS CNT FROM DOC_FILES WHERE IS_DELETED = 0');
    fs.writeFileSync(manifestPath, JSON.stringify({
      format: 'keeper-full-export',
      version: 1,
      appVersion: require('../../package.json').version,
      exportedAt: new Date().toISOString(),
      documents: Number(documentsRow.cnt),
      files: Number(filesRow.cnt),
    }));

    await backup.createFullArchive(archive, fbk, manifestPath);
    await audit.writeAudit({
      action: 'DB_EXPORT',
      entity: 'SETTINGS',
      payload: { mode: 'full', documents: Number(documentsRow.cnt), files: Number(filesRow.cnt) },
      req,
    });
    res.download(archive, `keeper-full-backup-${stamp}.zip`, () => {
      fs.rmSync(workDir, { recursive: true, force: true });
      fs.unlink(archive, () => {});
    });
  } catch (error) {
    fs.rmSync(workDir, { recursive: true, force: true });
    fs.unlink(archive, () => {});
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

/**
 * Загрузить резервную копию и заменить ею текущую базу.
 * Принимает полный архив .zip (база + файлы документов) или одиночный .fbk.
 */
router.post('/admin/db/import', ADMIN, upload.single('file'), async (req, res, next) => {
  if (!req.file) return next(badRequest('Приложите полный архив .zip или копию .fbk', { field: 'file' }));
  const uploadPath = req.file.path;
  const current = config.firebird.database;
  const dir = path.dirname(current);
  const stamp = Date.now();
  const restored = path.join(dir, `keeper-restored-${stamp}.fdb`);
  const previous = `${current}.before-import-${stamp}`;
  // рабочий каталог для распаковки полного архива
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'keeper-unpack-'));
  let fbk = uploadPath;
  let documentsDir = null;
  let filesCopied = 0;
  let swapped = false;

  try {
    // полный архив: достаём database.fbk и папку documents
    if (/\.zip$/i.test(req.file.originalname)) {
      await backup.extractArchive(uploadPath, workDir);
      const found = fs.readdirSync(workDir).find((name) => /\.fbk$/i.test(name));
      if (!found) {
        throw badRequest('В архиве нет резервной копии базы (.fbk) — это не пакет KEEPER', { field: 'file' });
      }
      fbk = path.join(workDir, found);
      const docs = path.join(workDir, 'documents');
      if (fs.existsSync(docs)) documentsDir = docs;
    }

    console.log('[db] restore →', restored);
    await backup.restore(fbk, restored);
    const documents = await checkDatabase(restored);
    console.log('[db] восстановлено, документов:', documents);

    // файлы копируем ДО подмены базы: сбой копирования не трогает текущую базу.
    // имена файлов — UUID, слияние с существующей папкой безопасно
    if (documentsDir) {
      console.log('[db] копирую файлы документов');
      filesCopied = copyTree(documentsDir, path.join(config.files.root, 'documents'));
      console.log('[db] файлов скопировано:', filesCopied);
    }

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
      payload: { documents, filesCopied, missingFiles: integrity.missingCount },
      req,
    });

    // база могла приехать без файлов (голый .fbk): предупреждаем о записях,
    // которые физически остались в FILES_ROOT прежнего сервера
    res.json({
      ok: true,
      documents,
      filesCopied,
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
    fs.rmSync(workDir, { recursive: true, force: true });
    fs.unlink(uploadPath, () => {});
    fs.unlink(restored, () => {});
  }
});

module.exports = router;
