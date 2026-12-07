'use strict';

/**
 * KEEPER — сервер приложения.
 * Один процесс: API, статика собранного фронтенда, SPA-fallback.
 */

const fs = require('fs');
const path = require('path');
const express = require('express');

const config = require('./lib/config');
const db = require('./lib/db');
const filesService = require('./lib/files');
const { bootstrap } = require('./lib/bootstrap');
const { attachAdmin } = require('./lib/adminMode');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', config.trustProxy);

// ---------------------------------------------------------------- базовые настройки
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: false, limit: '1mb' }));

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; "
    + "img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'"
  );
  if (!req.path.startsWith('/api')) res.setHeader('Cache-Control', 'no-store');
  // любая запись в картотеку делает кэш поиска неактуальным
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.path.startsWith('/api')) {
    require('./lib/searchCache').clear();
  }
  next();
});

// ---------------------------------------------------------------- служебные (всегда в корне)
app.use('/', require('./routes/health'));

// ---------------------------------------------------------------- API
const prefix = config.basePath === '/' ? '' : config.basePath;
const apiRouter = express.Router();

apiRouter.use(attachAdmin);
apiRouter.use(require('./routes/reference'));
apiRouter.use(require('./routes/admin'));
apiRouter.use(require('./routes/dbAdmin'));
apiRouter.use(require('./routes/documents'));
apiRouter.use(require('./routes/files'));
apiRouter.use(require('./routes/search'));
apiRouter.use(require('./routes/stats'));

app.use(`${prefix}/api/v1`, apiRouter);

// неизвестный API-адрес — JSON, не index.html
app.use(`${prefix}/api`, (_req, res) => {
  res.status(404).json({ error: 'Адрес API не найден', code: 'NOT_FOUND' });
});

// ---------------------------------------------------------------- статика и SPA
const distPath = config.distPath;
const hasDist = fs.existsSync(path.join(distPath, 'index.html'));

if (hasDist) {
  // сервис-воркер должен обновляться сразу: иначе браузер месяц держит старую
  // оболочку и «пропадают» исправления в интерфейсе
  app.use((req, res, next) => {
    if (req.path === '/sw.js' || req.path.endsWith('/sw.js')) {
      res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    }
    next();
  });
  app.use(prefix || '/', express.static(distPath, { index: false, maxAge: '1h' }));
  app.get(prefix ? `${prefix}/*` : '/*', (req, res, next) => {
    if (req.path.startsWith(`${prefix}/api/`)) return next();
    res.sendFile(path.join(distPath, 'index.html'));
  });
}

// ---------------------------------------------------------------- ошибки
app.use((error, req, res, _next) => {
  const status = error.status || 500;
  const code = error.code || (status === 500 ? 'INTERNAL' : 'ERROR');
  if (status >= 500) {
    console.error('[error]', req.method, req.originalUrl, error.message);
    if (!config.isProduction) console.error(error.stack);
  }
  res.status(status).json({
    error: status >= 500 ? 'Внутренняя ошибка сервера' : error.message,
    code,
    details: error.details || undefined,
  });
});

// ---------------------------------------------------------------- запуск
let httpServer = null;

async function start() {
  config.ensureDirs();
  filesService.ensureDirs();

  console.log(`[boot] KEEPER ${require('../package.json').version} · режим ${config.mode}`);
  console.log(`[boot] база: ${db.options.database}`);

  await bootstrap((message) => console.log(message));
  await db.testConnection();

  httpServer = app.listen(config.port, config.host, () => {
    const base = prefix || '';
    console.log(`[boot] сервер слушает http://${config.host}:${config.port}${base}/`);
    console.log(`[boot] API: http://${config.host}:${config.port}${base}/api/v1`);
    if (!hasDist) {
      console.log('[boot] dist/ не найден — API доступен, интерфейс не собран (vite build)');
    }
  });
}

function shutdown(signal) {
  console.log(`[boot] получен ${signal}, завершение…`);
  const finish = () => {
    db.destroy();
    process.exit(0);
  };
  if (httpServer) httpServer.close(finish);
  else finish();
  setTimeout(() => process.exit(1), 15000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('unhandledRejection', (reason) => {
  console.error('[fatal] необработанный отказ:', reason);
});

start().catch((error) => {
  console.error('[FATAL] не удалось запустить сервер:', error.message);
  console.error('  Проверьте server/.env и доступность Firebird.');
  if (/file not found|unavailable database|Не удалось создать базу/i.test(String(error.message))) {
    console.error('  Базы ещё нет: создайте её один раз командой npm run db:create');
  }
  process.exit(1);
});

module.exports = app;
