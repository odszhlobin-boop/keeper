'use strict';

/**
 * Сброс пароля админ-режима. Нужен, если пароль утерян: других способов
 * восстановления нет, учётных записей в системе не существует.
 *
 *   node server/scripts/reset-admin-password.js
 *   node server/scripts/reset-admin-password.js --password "МойПароль"
 */

const path = require('path');
const bcrypt = require('bcryptjs');

require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const config = require('../lib/config');
const db = require('../lib/db');
const { generatePassword, DEFAULT_PASSWORD } = require('../lib/passwords');
const { HASH_KEY, writeSetting } = require('../lib/bootstrap');

async function main() {
  const argIndex = process.argv.indexOf('--password');
  const requested = argIndex > -1 ? String(process.argv[argIndex + 1] || '').trim() : '';

  if (argIndex > -1 && requested.length < 4) {
    console.error('[reset] пароль короче 4 символов');
    process.exit(1);
  }

  const password = requested || generatePassword(16);

  await db.testConnection();
  const existing = await db.queryOne('SELECT SETTING_KEY FROM SETTINGS WHERE SETTING_KEY = ?', [HASH_KEY]);
  if (!existing) {
    console.error('[reset] база не инициализирована: нет записи пароля. Запустите сервер один раз.');
    process.exit(1);
  }

  await writeSetting(HASH_KEY, bcrypt.hashSync(password, config.bcryptRounds));
  await writeSetting('ADMIN_PASSWORD_GENERATED', '0');

  console.log('='.repeat(64));
  console.log('[reset] Новый пароль админ-режима:');
  console.log('');
  console.log(`    ${password}`);
  console.log('');
  console.log('[reset] Войдите в админ-режим и при необходимости смените пароль в «Настройках».');
  console.log('='.repeat(64));

  db.destroy();
  process.exit(0);
}

main().catch((error) => {
  console.error('[reset] не удалось сбросить пароль:', error.message);
  process.exit(1);
});
