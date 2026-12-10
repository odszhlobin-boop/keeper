'use strict';

const fs = require('fs');
const path = require('path');
const express = require('express');
const pkg = require('../../package.json');
const config = require('../lib/config');
const db = require('../lib/db');

const router = express.Router();

/**
 * Отметка сборки: dist/version.json пишет vite при сборке интерфейса.
 * Если файла нет, остаётся BUILD_ID (или «dev»).
 */
function buildStamp() {
  try {
    const raw = fs.readFileSync(path.join(config.distPath, 'version.json'), 'utf8');
    const parsed = JSON.parse(raw);
    return {
      build: parsed.builtAt || process.env.BUILD_ID || 'dev',
      builtAt: parsed.builtAt || null,
      version: parsed.version || pkg.version,
    };
  } catch {
    return { build: process.env.BUILD_ID || 'dev', builtAt: null, version: pkg.version };
  }
}

router.get('/healthz', (_req, res) => {
  res.json({ status: 'ok', uptimeSec: Math.round(process.uptime()) });
});

router.get('/version', (_req, res) => {
  const stamp = buildStamp();
  res.json({
    // версия интерфейса и сервера одна: package.json правится одним коммитом
    version: stamp.version,
    build: stamp.build,
    builtAt: stamp.builtAt,
    apiVersion: 'v1',
    mode: config.mode,
  });
});

router.get('/readyz', async (_req, res) => {
  try {
    await db.testConnection();
    res.json({ status: 'ready', checks: { firebird: 'ok' } });
  } catch (error) {
    res.status(503).json({ status: 'degraded', checks: { firebird: error.message } });
  }
});

module.exports = router;
