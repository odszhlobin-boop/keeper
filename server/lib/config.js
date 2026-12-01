'use strict';

/**
 * Конфигурация сервера. Единственный источник значений из окружения.
 * Ошибки собираются все сразу, процесс завершается в точке входа.
 */

const path = require('path');
const fs = require('fs');

require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

function parseSize(value, fallback) {
  if (!value) return fallback;
  const match = String(value).trim().match(/^(\d+)\s*(b|kb|mb|gb)?$/i);
  if (!match) return fallback;
  const amount = Number(match[1]);
  const unit = (match[2] || 'b').toLowerCase();
  const factor = { b: 1, kb: 1024, mb: 1024 * 1024, gb: 1024 * 1024 * 1024 }[unit];
  return amount * factor;
}

function normalizeBasePath(value) {
  const raw = (value || '/').trim();
  if (raw === '/' || raw === '') return '/';
  return '/' + raw.replace(/^\/+|\/+$/g, '');
}

function build() {
  const problems = [];

  const need = (name) => {
    const value = process.env[name];
    if (!value || !String(value).trim()) {
      problems.push(`${name} не задан`);
      return '';
    }
    return String(value).trim();
  };

  const fbPassword = need('FB_PASSWORD');
  const fbDatabase = need('FB_DATABASE');
  const jwtSecret = need('JWT_SECRET');
  const filesRoot = need('FILES_ROOT');

  const mode = (process.env.KEEPER_MODE || 'development').trim();
  const isProduction = mode === 'production';

  if (jwtSecret && jwtSecret.length < 32) {
    problems.push('JWT_SECRET короче 32 символов');
  }

  const config = {
    mode,
    isProduction,
    host: (process.env.HOST || '0.0.0.0').trim(),
    port: Number(process.env.PORT || 8444),
    basePath: normalizeBasePath(process.env.BASE_PATH),
    publicUrl: (process.env.PUBLIC_URL || '').trim(),

    /**
     * Сколько прокси стоит перед приложением. Нужно для правильного IP в аудите
     * и для rate-limit: при `true` клиент подделывает X-Forwarded-For и обходит
     * ограничение попыток входа.
     *   0 / не задано — прямой доступ (порт 8444);
     *   1            — один прокси (вариант с BASE_PATH через АИС «Листки осмотра»).
     */
    trustProxy: (() => {
      const raw = (process.env.TRUST_PROXY || '').trim().toLowerCase();
      if (!raw || raw === 'false' || raw === '0') return false;
      if (raw === 'true') return 1;
      const hops = Number(raw);
      return Number.isFinite(hops) && hops > 0 ? hops : false;
    })(),

    jwtSecret,
    jwtExpires: (process.env.JWT_EXPIRES || '8h').trim(),
    bcryptRounds: Number(process.env.BCRYPT_ROUNDS || 12),
    adminDefaultPassword: (process.env.ADMIN_DEFAULT_PASSWORD || 'adminODS').trim(),

    firebird: {
      host: (process.env.FB_HOST || '127.0.0.1').trim(),
      port: Number(process.env.FB_PORT || 3050),
      database: fbDatabase,
      user: (process.env.FB_USER || 'SYSDBA').trim(),
      password: fbPassword,
      pool: Number(process.env.FB_POOL || 10),
    },

    files: {
      root: filesRoot,
      maxSize: parseSize(process.env.FILES_MAX_SIZE, 50 * 1024 * 1024),
      allowedExt: [
        'pdf', 'doc', 'docx', 'xls', 'xlsx', 'odt', 'ods', 'rtf', 'txt',
        'jpg', 'jpeg', 'png', 'tif', 'tiff', 'zip',
      ],
    },

    logLevel: (process.env.LOG_LEVEL || 'info').trim(),
    distPath: path.join(__dirname, '..', '..', 'dist'),
  };

  if (!['development', 'production'].includes(config.mode)) {
    problems.push(`KEEPER_MODE должен быть development или production, получено "${config.mode}"`);
  }
  if (isProduction && !filesRoot) {
    problems.push('FILES_ROOT обязателен в production');
  }
  if (config.adminDefaultPassword && config.adminDefaultPassword.length < 3) {
    problems.push('ADMIN_DEFAULT_PASSWORD короче 3 символов');
  }

  return { config, problems };
}

const { config, problems } = build();

if (problems.length > 0) {
  console.error('[config] Отсутствует или некорректна конфигурация:');
  for (const problem of problems) console.error('  - ' + problem);
  console.error('[config] Проверьте server/.env (образец — .env.example)');
  process.exit(1);
}

function ensureDirs() {
  const dirs = [config.files.root, path.join(config.files.root, 'documents'),
    path.join(config.files.root, 'tmp'), path.dirname(config.firebird.database)];
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  }
}

module.exports = config;
module.exports.ensureDirs = ensureDirs;


