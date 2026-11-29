'use strict';

const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const config = require('./config');
const db = require('./db');
const { forbidden } = require('./errors');

function signToken() {
  return jwt.sign({ role: 'admin' }, config.jwtSecret, { expiresIn: config.jwtExpires });
}

function readToken(req) {
  const header = req.headers.authorization || '';
  return header.startsWith('Bearer ') ? header.slice(7).trim() : null;
}

/**
 * Отзыв токенов. Выход из админ-режима должен гасить выданный токен, иначе
 * скопированная строка живёт до истечения срока (8 часов).
 * Хранится в памяти процесса: при перезапуске список пуст, но и токены
 * после смены пароля гасятся отметкой времени.
 */
const revokedTokens = new Map(); // токен -> момент истечения, мс
let revokedBefore = 0; // токены, выданные раньше этого момента, недействительны

function pruneRevoked(now) {
  for (const [token, expiresAt] of revokedTokens) {
    if (expiresAt <= now) revokedTokens.delete(token);
  }
}

function revokeToken(token) {
  if (!token) return;
  let expiresAt = Date.now() + 8 * 60 * 60 * 1000;
  try {
    const payload = jwt.decode(token) || {};
    if (payload.exp) expiresAt = payload.exp * 1000;
  } catch {
    // токен нечитаем — держим отзыв до типового срока
  }
  revokedTokens.set(token, expiresAt);
}

function revokeAll() {
  revokedBefore = Date.now();
  revokedTokens.clear();
}

function isRevoked(token, payload) {
  const now = Date.now();
  pruneRevoked(now);
  if (revokedTokens.has(token)) return true;
  if (payload && payload.iat && payload.iat * 1000 <= revokedBefore) return true;
  return false;
}

/** Разбирает токен и кладёт признак админ-режима в запрос. Никогда не бросает. */
function attachAdmin(req, _res, next) {
  req.isAdmin = false;
  const token = readToken(req);
  if (!token) return next();
  try {
    const payload = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
    req.isAdmin = payload.role === 'admin' && !isRevoked(token, payload);
  } catch (error) {
    req.isAdmin = false;
  }
  next();
}

function requireAdmin(req, _res, next) {
  if (!req.isAdmin) return next(forbidden('Включите режим администратора'));
  next();
}

async function loadPasswordHash() {
  const row = await db.queryOne(
    "SELECT SETTING_VALUE FROM SETTINGS WHERE SETTING_KEY = 'ADMIN_PASSWORD_HASH'"
  );
  return row ? row.setting_value : null;
}

async function verifyPassword(password) {
  if (!password) return false;
  const hash = await loadPasswordHash();
  if (!hash) return false;
  return bcrypt.compareSync(String(password), hash);
}

async function changePassword(currentPassword, nextPassword) {
  const ok = await verifyPassword(currentPassword);
  if (!ok) return false;
  const hash = bcrypt.hashSync(String(nextPassword), config.bcryptRounds);
  await db.execute(
    "UPDATE SETTINGS SET SETTING_VALUE = ?, UPDATED_AT = CURRENT_TIMESTAMP WHERE SETTING_KEY = 'ADMIN_PASSWORD_HASH'",
    [hash]
  );
  // смена пароля закрывает все ранее выданные сессии
  revokeAll();
  return true;
}

module.exports = {
  signToken,
  readToken,
  attachAdmin,
  requireAdmin,
  revokeToken,
  revokeAll,
  verifyPassword,
  changePassword,
  jwtExpires: config.jwtExpires,
};

