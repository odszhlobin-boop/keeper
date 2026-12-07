'use strict';

/**
 * Резервная копия базы и восстановление через gbak (Firebird).
 * Путь к утилитам можно переопределить переменной FIREBIRD_BIN.
 */

const path = require('path');
const { execFile } = require('child_process');
const config = require('./config');

const BIN_DIR = process.env.FIREBIRD_BIN || 'C:\\Program Files\\Firebird\\Firebird_5_0';
const GBAK = path.join(BIN_DIR, 'gbak.exe');
const GFIX = path.join(BIN_DIR, 'gfix.exe');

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

module.exports = {
  backup,
  restore,
  shutdownDatabase,
  bringOnline,
  target,
  BIN_DIR,
};
