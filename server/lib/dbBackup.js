'use strict';

/**
 * Резервная копия базы и восстановление через gbak (Firebird).
 * Полный пакет переноса — zip: database.fbk + documents/ + manifest.json
 * (упаковка через системный tar.exe, без новых npm-зависимостей).
 * Путь к утилитам можно переопределить переменными FIREBIRD_BIN и TAR_BIN.
 */

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const config = require('./config');

const BIN_DIR = process.env.FIREBIRD_BIN || 'C:\\Program Files\\Firebird\\Firebird_5_0';
const GBAK = path.join(BIN_DIR, 'gbak.exe');
const GFIX = path.join(BIN_DIR, 'gfix.exe');
const TAR = process.env.TAR_BIN || path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');

function run(tool, args, timeoutMs = 10 * 60 * 1000) {
  return new Promise((resolve, reject) => {
    execFile(tool, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(String(stderr || error.message).trim().split('\n').slice(-3).join(' ')));
        return;
      }
      resolve({ stdout, stderr });
    });
  });
}

function runPowerShell(command, timeoutMs = 20 * 60 * 1000) {
  return run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', command], timeoutMs);
}

function tarAvailable() {
  try {
    return fs.existsSync(TAR);
  } catch {
    return false;
  }
}

/** Куда подключаться: host:путь к файлу базы. */
function target() {
  return `${config.firebird.host}:${config.firebird.database}`;
}

function credentials() {
  return ['-user', config.firebird.user, '-password', config.firebird.password];
}

/** Полная резервная копия базы в файл .fbk. */
async function backup(fbkPath) {
  await run(GBAK, ['-b', ...credentials(), target(), fbkPath]);
  return fbkPath;
}

/** Восстановление .fbk в новый файл базы. */
async function restore(fbkPath, databasePath) {
  await run(GBAK, ['-c', ...credentials(), fbkPath, databasePath]);
  return databasePath;
}

/** Отключить клиентов от базы перед заменой файла. */
async function shutdownDatabase() {
  await run(GFIX, ['-shut', 'full', '-force', '0', '-user', config.firebird.user, '-password', config.firebird.password, target()]);
}

async function bringOnline() {
  await run(GFIX, ['-user', config.firebird.user, '-password', config.firebird.password, '-online', target()]);
}

/**
 * Полный пакет переноса: один zip с database.fbk, manifest.json и папкой
 * documents из FILES_ROOT. База и файлы едут вместе — карточки на новом
 * месте открываются сразу, без «файла нет на сервере».
 */
async function createFullArchive(archivePath, fbkPath, manifestPath) {
  if (tarAvailable()) {
    await run(TAR, [
      '--format', 'zip', '-c', '-f', archivePath,
      '-C', config.files.root, 'documents',
      '-C', path.dirname(fbkPath), path.basename(fbkPath), path.basename(manifestPath),
    ], 20 * 60 * 1000);
    return archivePath;
  }
  // запасной путь без tar.exe (Windows PowerShell 5.1 всегда есть)
  const quote = (value) => `'${String(value).replace(/'/g, "''")}'`;
  await runPowerShell(
    `Compress-Archive -Path ${quote(path.join(config.files.root, 'documents'))},`
    + ` ${quote(fbkPath)}, ${quote(manifestPath)} -DestinationPath ${quote(archivePath)} -Force`
  );
  return archivePath;
}

/** Распаковка загруженного архива в каталог. */
async function extractArchive(archivePath, targetDir) {
  fs.mkdirSync(targetDir, { recursive: true });
  if (tarAvailable()) {
    await run(TAR, ['-x', '-f', archivePath, '-C', targetDir], 20 * 60 * 1000);
    return targetDir;
  }
  // Expand-Archive требует расширение .zip
  let zipPath = archivePath;
  if (!/\.zip$/i.test(archivePath)) {
    zipPath = `${archivePath}.zip`;
    fs.renameSync(archivePath, zipPath);
  }
  const quote = (value) => `'${String(value).replace(/'/g, "''")}'`;
  await runPowerShell(`Expand-Archive -LiteralPath ${quote(zipPath)} -DestinationPath ${quote(targetDir)} -Force`);
  return targetDir;
}

module.exports = {
  backup,
  restore,
  shutdownDatabase,
  bringOnline,
  createFullArchive,
  extractArchive,
  target,
  BIN_DIR,
};
