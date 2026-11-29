'use strict';

const bcrypt = require('bcryptjs');
const config = require('./config');
const db = require('./db');
const { planPassword, DEFAULT_PASSWORD } = require('./passwords');
const { migrate } = require('./migrator');

const HASH_KEY = 'ADMIN_PASSWORD_HASH';
const SEED_KEY = 'ADMIN_PASSWORD_SEED';

async function readSetting(key) {
  const row = await db.queryOne('SELECT SETTING_VALUE FROM SETTINGS WHERE SETTING_KEY = ?', [key]);
  return row ? row.setting_value : null;
}

async function writeSetting(key, value) {
  const existing = await db.queryOne('SELECT SETTING_KEY FROM SETTINGS WHERE SETTING_KEY = ?', [key]);
  if (existing) {
    await db.execute(
      'UPDATE SETTINGS SET SETTING_VALUE = ?, UPDATED_AT = CURRENT_TIMESTAMP WHERE SETTING_KEY = ?',
      [value, key]
    );
  } else {
    await db.execute('INSERT INTO SETTINGS (SETTING_KEY, SETTING_VALUE) VALUES (?, ?)', [key, value]);
  }
}

function banner(lines) {
  const line = '='.repeat(64);
  console.log(line);
  for (const text of lines) console.log(text);
  console.log(line);
}

/**
 * Ставит пароль админ-режима при первом запуске.
 * Уже установленный пароль не перезаписывается: смена — через «Настройки»
 * или скриптом reset-admin-password.
 */
async function ensureAdminPassword(log = console.log) {
  const hash = await readSetting(HASH_KEY);
  const seed = await readSetting(SEED_KEY);
  const plan = planPassword({
    hasHash: Boolean(hash),
    seed,
    configured: config.adminDefaultPassword,
  });

  if (plan.action === 'create') {
    await writeSetting(HASH_KEY, bcrypt.hashSync(plan.password, config.bcryptRounds));
    await writeSetting(SEED_KEY, plan.password);

    if (plan.isDefault) {
      banner([
        `[bootstrap] Пароль админ-режима по умолчанию: ${plan.password}`,
        '[bootstrap] Смените его в разделе «Настройки» сразу после установки.',
        '[bootstrap] Забыли пароль: npm run admin:reset',
      ]);
    } else {
      banner([
        '[bootstrap] Пароль админ-режима взят из ADMIN_DEFAULT_PASSWORD.',
        '[bootstrap] При необходимости смените его в разделе «Настройки».',
        '[bootstrap] Забыли пароль: npm run admin:reset',
      ]);
    }
    return { created: true, isDefault: plan.isDefault };
  }

  // Пароль уже стоит. Если конфигурация разошлась с тем, с чем база создавалась —
  // предупреждаем: молча менять пароль нельзя, это заблокирует администратора.
  if (plan.stale) {
    banner([
      '[bootstrap] ВНИМАНИЕ: пароль админ-режима уже установлен и не меняется автоматически.',
      '[bootstrap] В server/.env указан другой ADMIN_DEFAULT_PASSWORD, чем при первом запуске.',
      `[bootstrap] Чтобы применить новый: npm run admin:reset -- --password ${plan.password}`,
      '[bootstrap] Если пароль забыт — та же команда без параметра выдаст случайный.',
    ]);
  }

  return { created: false, isDefault: false, stale: plan.stale };
}

async function bootstrap(log = console.log) {
  await db.ensureDatabaseFile();
  const state = await db.attachOrCreate();
  if (state === 'created') log(`[bootstrap] база создана: ${db.options.database}`);

  await db.testConnection();
  const applied = await migrate(log);
  const admin = await ensureAdminPassword(log);
  return { created: state === 'created', migrations: applied, admin };
}

module.exports = { bootstrap, ensureAdminPassword, readSetting, writeSetting, HASH_KEY, SEED_KEY, DEFAULT_PASSWORD };
