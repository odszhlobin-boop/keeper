'use strict';

const crypto = require('crypto');

/** Пароль админ-режима по умолчанию, если ADMIN_DEFAULT_PASSWORD не задан. */
const DEFAULT_PASSWORD = 'adminODS';

/** Без похожих символов: 0/O, 1/l/I, чтобы пароль можно было продиктовать. */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';

/**
 * Криптостойкий пароль без двусмысленных символов.
 * Случайные байты отбрасываются, если выходят за границу, кратную длине алфавита,
 * чтобы не было смещения распределения.
 */
function generatePassword(length = 16) {
  const limit = Math.floor(256 / ALPHABET.length) * ALPHABET.length;
  let password = '';
  while (password.length < length) {
    for (const byte of crypto.randomBytes(length)) {
      if (byte >= limit) continue;
      password += ALPHABET[byte % ALPHABET.length];
      if (password.length === length) break;
    }
  }
  return password;
}

/**
 * Что делать с паролем при старте.
 * Возвращает:
 *   { action: 'create', password }        — пароля ещё нет, ставим текущий из конфигурации
 *   { action: 'keep',   stale: boolean }  — пароль уже установлен; stale = конфигурация изменилась
 */
function planPassword({ hasHash, seed, configured }) {
  const password = (configured || '').trim() || DEFAULT_PASSWORD;
  if (!hasHash) return { action: 'create', password, isDefault: password === DEFAULT_PASSWORD };
  return { action: 'keep', password, stale: Boolean(seed) && seed !== password };
}

module.exports = { generatePassword, planPassword, DEFAULT_PASSWORD };
