'use strict';

/**
 * Создание пустой базы KEEPER штатным isql — резервный путь.
 *
 * Обычно база создаётся сама при первом `npm start`: сервер делает каталог,
 * файл базы, миграции и сиды. Этот скрипт нужен, когда автосоздание не сработало —
 * например, у службы Firebird нет прав на каталог или серверный op_create
 * отклоняется. Параметры берём из server/.env: пароль не попадает ни в командную
 * строку, ни в файлы (передаётся через ISC_USER/ISC_PASSWORD).
 *
 * Использование: npm run db:create
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const config = require('../lib/config');

const ISQL_CANDIDATES = [
  process.env.FB_ISQL,
  'C:\\Program Files\\Firebird\\Firebird_5_0\\isql.exe',
  'C:\\Program Files\\Firebird\\Firebird_4_0\\isql.exe',
  'C:\\Program Files\\Firebird\\Firebird_3_0\\isql.exe',
  'C:\\Program Files (x86)\\Firebird\\Firebird_3_0\\isql.exe',
  '/opt/firebird/bin/isql',
  '/usr/bin/isql-fb',
].filter(Boolean);

function findIsql() {
  for (const candidate of ISQL_CANDIDATES) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function fail(message) {
  console.error('[db:create] ' + message);
  process.exit(1);
}

const database = config.firebird.database;

if (fs.existsSync(database)) {
  console.log('[db:create] база уже существует: ' + database);
  process.exit(0);
}

const isql = findIsql();
if (!isql) {
  fail('не найден isql. Укажите полный путь в переменной FB_ISQL в server/.env');
}

const directory = path.dirname(database);
if (!fs.existsSync(directory)) fs.mkdirSync(directory, { recursive: true });

const script = [
  `CREATE DATABASE '${database.replace(/'/g, "''")}'`,
  `  USER '${config.firebird.user}' PASSWORD '${config.firebird.password}'`,
  '  PAGE_SIZE 4096 DEFAULT CHARACTER SET UTF8;',
].join('\n');

console.log('[db:create] isql: ' + isql);
console.log('[db:create] создаю базу ' + database);

let output = '';
try {
  output = execFileSync(isql, ['-quiet'], {
    input: script,
    encoding: 'utf8',
    env: {
      ...process.env,
      ISC_USER: config.firebird.user,
      ISC_PASSWORD: config.firebird.password,
    },
  });
} catch (error) {
  const detail = (error.stdout || '') + (error.stderr || '') || error.message;
  fail('isql завершился с ошибкой:\n' + String(detail).trim());
}

const tail = String(output || '').trim();
if (tail) console.log(tail);

if (!fs.existsSync(database)) {
  fail('файл базы не появился. Проверьте путь в FB_DATABASE и права службы Firebird');
}

console.log('[db:create] готово. Дальше: npm start — схема и пароль админ-режима создадутся сами');
