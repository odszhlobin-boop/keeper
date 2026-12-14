'use strict';

const dns = require('dns').promises;
const express = require('express');
const rateLimit = require('express-rate-limit');
const adminMode = require('../lib/adminMode');
const audit = require('../lib/audit');
const db = require('../lib/db');
const v = require('../lib/validate');
const { badRequest } = require('../lib/errors');

const router = express.Router();

const elevateLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Слишком много попыток, подождите минуту', code: 'RATE_LIMITED' },
});

/**
 * Кто вошёл: IP, имя компьютера (обратный DNS, если отвечает) и браузер.
 * Обратный DNS ограничен по времени — вход не должен ждать сеть.
 */
async function clientInfo(req) {
  const ip = (req.ip || req.socket?.remoteAddress || '').replace(/^::ffff:/, '') || null;
  let hostname = null;
  if (ip) {
    try {
      const names = await Promise.race([
        dns.reverse(ip),
        new Promise((resolve) => setTimeout(() => resolve([]), 400)),
      ]);
      hostname = names && names[0] ? String(names[0]).replace(/\.$/, '') : null;
    } catch {
      hostname = null;
    }
  }
  return {
    ip,
    hostname: hostname || (ip === '127.0.0.1' || ip === '::1' ? 'localhost' : null),
    userAgent: String(req.headers['user-agent'] || '').slice(0, 200),
  };
}

router.post('/admin/elevate', elevateLimiter, async (req, res, next) => {
  try {
    const password = v.str(req.body.password, 'password', { required: true, max: 200 });
    const info = await clientInfo(req);
    const ok = await adminMode.verifyPassword(password);
    if (!ok) {
      await audit.writeAudit({
        action: 'ADMIN_ELEVATE_FAILED', entity: 'SETTINGS', payload: info, req,
      });
      return res.status(403).json({ error: 'Неверный пароль', code: 'INVALID_PASSWORD' });
    }
    req.isAdmin = true;
    await audit.writeAudit({ action: 'ADMIN_ELEVATE', entity: 'SETTINGS', payload: info, req });
    res.json({ admin: true, token: adminMode.signToken(), expiresIn: adminMode.jwtExpires });
  } catch (error) {
    next(error);
  }
});

router.get('/admin/session', (req, res) => {
  res.json({ admin: Boolean(req.isAdmin) });
});

router.post('/admin/drop', async (req, res, next) => {
  try {
    // выход должен гасить выданный токен, а не только состояние на клиенте
    adminMode.revokeToken(adminMode.readToken(req));
    if (req.isAdmin) {
      const info = await clientInfo(req);
      await audit.writeAudit({ action: 'ADMIN_DROP', entity: 'SETTINGS', payload: info, req });
    }
    res.json({ admin: false });
  } catch (error) {
    next(error);
  }
});

/**
 * Журнал входов в админ-режим: одинаковые пользователи (один компьютер)
 * сгруппированы — показываем последний вход и общее число входов.
 */
router.get('/admin/logins', adminMode.requireAdmin, async (req, res, next) => {
  try {
    const rows = await db.query(
      `SELECT ID, AT_TS, IP, ACT, PAYLOAD
         FROM AUDIT_LOG
        WHERE ACT IN ('ADMIN_ELEVATE', 'ADMIN_DROP', 'ADMIN_ELEVATE_FAILED')
        ORDER BY AT_TS DESC ROWS 500`
    );

    const groups = new Map();
    for (const row of rows) {
      let payload = {};
      try {
        payload = row.payload ? JSON.parse(row.payload) : {};
      } catch {
        payload = {};
      }
      const ip = (row.ip || payload.ip || '').replace(/^::ffff:/, '') || '';
      const hostname = typeof payload.hostname === 'string' ? payload.hostname : '';
      const browser = typeof payload.userAgent === 'string' ? payload.userAgent : '';
      // один пользователь = один компьютер: имя в сети, иначе IP.
      // старые записи без имени для локального адреса сливаем в localhost
      const loopback = ip === '127.0.0.1' || ip === '::1';
      const key = loopback ? 'localhost' : (hostname || ip || 'unknown');

      let group = groups.get(key);
      if (!group) {
        group = {
          key,
          hostname: hostname || (loopback ? 'localhost' : null),
          ip: ip || null,
          browser,
          lastAt: row.at_ts instanceof Date ? row.at_ts.toISOString() : row.at_ts,
          lastAction: row.act,
          logins: 0,
          failed: 0,
          enters: 0,
        };
        groups.set(key, group);
      }
      // строки идут от новых к старым: первая встреченная — последний вход
      if (row.act === 'ADMIN_ELEVATE') group.logins += 1;
      if (row.act === 'ADMIN_ELEVATE_FAILED') group.failed += 1;
      if (row.act === 'ADMIN_ELEVATE' || row.act === 'ADMIN_ELEVATE_FAILED') group.enters += 1;
    }

    const items = [...groups.values()].sort((a, b) => String(b.lastAt).localeCompare(String(a.lastAt)));
    res.json(items);
  } catch (error) {
    next(error);
  }
});

router.put('/admin/password', adminMode.requireAdmin, async (req, res, next) => {
  try {
    const currentPassword = v.str(req.body.currentPassword, 'currentPassword', { required: true, max: 200 });
    const nextPassword = v.str(req.body.nextPassword, 'nextPassword', { required: true, max: 200 });
    if (nextPassword.length < 4) throw badRequest('Новый пароль короче 4 символов', { field: 'nextPassword' });
    if (nextPassword === currentPassword) throw badRequest('Новый пароль совпадает с текущим', { field: 'nextPassword' });
    const ok = await adminMode.changePassword(currentPassword, nextPassword);
    if (!ok) {
      await audit.writeAudit({ action: 'CHANGE_ADMIN_PASSWORD_FAILED', entity: 'SETTINGS', req });
      return res.status(403).json({ error: 'Неверный текущий пароль', code: 'INVALID_PASSWORD' });
    }
    await audit.writeAudit({ action: 'CHANGE_ADMIN_PASSWORD', entity: 'SETTINGS', req });
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

router.get('/admin/audit', adminMode.requireAdmin, async (req, res, next) => {
  try {
    const page = v.int(req.query._page, '_page') || 1;
    const limit = Math.min(200, v.int(req.query._limit, '_limit') || 50);
    const offset = (page - 1) * limit;
    const action = v.str(req.query.action, 'action', { max: 40 });
    const documentId = v.int(req.query.documentId, 'documentId');

    const clauses = ['1 = 1'];
    const params = [];
    if (action) { clauses.push('ACT = ?'); params.push(action); }
    if (documentId) { clauses.push('DOCUMENT_ID = ?'); params.push(documentId); }
    const where = ' WHERE ' + clauses.join(' AND ');

    const total = await db.queryOne(`SELECT COUNT(*) AS CNT FROM AUDIT_LOG${where}`, params);
    const rows = await db.query(
      `SELECT ID, AT_TS, IP, IS_ADMIN, ACT, ENTITY, ENTITY_ID, DOCUMENT_ID, PAYLOAD
         FROM AUDIT_LOG${where} ORDER BY AT_TS DESC ROWS ? TO ?`,
      [...params, offset + 1, offset + limit]
    );

    res.json({
      items: rows.map(audit.toDto),
      total: Number(total.cnt),
      page,
      limit,
    });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
