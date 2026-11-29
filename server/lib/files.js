'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const config = require('./config');
const { badRequest } = require('./errors');

const MIME_BY_EXT = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  rtf: 'application/rtf',
  txt: 'text/plain; charset=utf-8',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  zip: 'application/zip',
};

function tmpDir() {
  return path.join(config.files.root, 'tmp');
}

function documentsDir() {
  return path.join(config.files.root, 'documents');
}

function ensureDirs() {
  for (const dir of [config.files.root, tmpDir(), documentsDir()]) {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  }
}

function extensionOf(name) {
  const ext = path.extname(String(name || '')).replace('.', '').toLowerCase();
  return ext;
}

function assertAllowed(originalName) {
  const ext = extensionOf(originalName);
  if (!ext || !config.files.allowedExt.includes(ext)) {
    throw badRequest(
      `Тип файла не разрешён (${ext || 'без расширения'}). Допустимо: ${config.files.allowedExt.join(', ')}`
    );
  }
  return ext;
}

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, done) => {
      ensureDirs();
      done(null, tmpDir());
    },
    filename: (_req, file, done) => {
      const ext = extensionOf(file.originalname);
      done(null, `${crypto.randomUUID()}${ext ? '.' + ext : ''}`);
    },
  }),
  limits: { fileSize: config.files.maxSize, files: 1 },
});

/**
 * Имя принятого файла. multer (busboy) декодирует заголовок как latin1,
 * поэтому «Инструкция.pdf» приходит как «Ð˜Ð½ÑÑ‚Ñ€ÑƒÐºÑ†Ð¸Ñ.pdf».
 * Возвращаем UTF-8 на место; если восстановить нечего — оставляем как было.
 */
function decodeFileName(name) {
  const text = String(name || '');
  if (!/[^\x00-\x7f]/.test(text)) return text;
  const restored = Buffer.from(text, 'latin1').toString('utf8');
  return restored.includes('\uFFFD') ? text : restored;
}

/** Ставится сразу после upload: исправляет имя до обработчиков маршрута. */
function fixUploadName(req, _res, next) {
  if (req.file) req.file.originalname = decodeFileName(req.file.originalname);
  if (Array.isArray(req.files)) {
    for (const file of req.files) file.originalname = decodeFileName(file.originalname);
  }
  next();
}

function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

/** Переносит принятый файл в постоянное хранилище, считает SHA-256. */
async function storeUpload(tempPath, originalName) {
  const ext = assertAllowed(originalName);
  const now = new Date();
  const year = String(now.getFullYear());
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const targetDir = path.join(documentsDir(), year, month);
  if (!fs.existsSync(targetDir)) fs.mkdirSync(targetDir, { recursive: true });

  const storedName = `${crypto.randomUUID()}.${ext}`;
  const absolutePath = path.join(targetDir, storedName);
  const sha256 = await sha256File(tempPath);
  fs.renameSync(tempPath, absolutePath);
  const stat = fs.statSync(absolutePath);

  return {
    storedPath: path.posix.join('documents', year, month, storedName),
    absolutePath,
    sizeBytes: stat.size,
    sha256,
    mime: MIME_BY_EXT[ext] || 'application/octet-stream',
    extension: ext,
  };
}

function absolutePathOf(storedPath) {
  const root = path.resolve(config.files.root);
  const resolved = path.resolve(root, String(storedPath || '').replace(/^[\\/]+/, ''));
  if (!resolved.startsWith(root + path.sep)) {
    throw badRequest('Некорректный путь к файлу');
  }
  return resolved;
}

function removeStored(storedPath) {
  try {
    const absolute = absolutePathOf(storedPath);
    if (fs.existsSync(absolute)) fs.unlinkSync(absolute);
  } catch (error) {
    console.error('[files] не удалось удалить файл:', error.message);
  }
}

function formatSize(bytes) {
  const value = Number(bytes) || 0;
  if (value >= 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} МБ`;
  if (value >= 1024) return `${(value / 1024).toFixed(0)} КБ`;
  return `${value} Б`;
}

module.exports = {
  upload,
  fixUploadName,
  decodeFileName,
  ensureDirs,
  storeUpload,
  absolutePathOf,
  removeStored,
  MIME_BY_EXT,
  formatSize,
  osTmp: os.tmpdir(),
};
