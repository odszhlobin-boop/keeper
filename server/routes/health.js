'use strict';

const express = require('express');
const pkg = require('../../package.json');
const config = require('../lib/config');
const db = require('../lib/db');

const router = express.Router();

router.get('/healthz', (_req, res) => {
  res.json({ status: 'ok', uptimeSec: Math.round(process.uptime()) });
});

router.get('/version', (_req, res) => {
  res.json({
    version: pkg.version,
    build: process.env.BUILD_ID || 'dev',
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
