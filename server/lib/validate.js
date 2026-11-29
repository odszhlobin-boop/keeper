'use strict';

const { badRequest } = require('./errors');

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function str(value, field, options = {}) {
  const { max = 2000, required = false, trim = true } = options;
  if (value === undefined || value === null || value === '') {
    if (required) throw badRequest(`Поле «${field}» обязательно`, { field });
    return null;
  }
  const text = trim ? String(value).trim() : String(value);
  if (!text && required) throw badRequest(`Поле «${field}» обязательно`, { field });
  if (text.length > max) throw badRequest(`Поле «${field}» длиннее ${max} символов`, { field });
  return text || null;
}

function int(value, field, options = {}) {
  const { min = 0, max = Number.MAX_SAFE_INTEGER, required = false } = options;
  if (value === undefined || value === null || value === '') {
    if (required) throw badRequest(`Поле «${field}» обязательно`, { field });
    return null;
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed)) throw badRequest(`Поле «${field}» должно быть целым`, { field });
  if (parsed < min || parsed > max) throw badRequest(`Поле «${field}» вне диапазона`, { field });
  return parsed;
}

function date(value, field, required = false) {
  if (value === undefined || value === null || value === '') {
    if (required) throw badRequest(`Поле «${field}» обязательно`, { field });
    return null;
  }
  const text = String(value).slice(0, 10);
  if (!DATE_RE.test(text)) throw badRequest(`Поле «${field}» должно быть датой ГГГГ-ММ-ДД`, { field });
  return text;
}

function oneOf(value, field, allowed, fallback = null) {
  if (value === undefined || value === null || value === '') return fallback;
  const text = String(value);
  if (!allowed.includes(text)) {
    throw badRequest(`Поле «${field}»: допустимо ${allowed.join(', ')}`, { field });
  }
  return text;
}

function flag(value, fallback = 0) {
  if (value === undefined || value === null || value === '') return fallback;
  if (value === true || value === 'true' || value === 1 || value === '1') return 1;
  return 0;
}

function idList(value, field) {
  if (!value) return [];
  const parts = Array.isArray(value) ? value : String(value).split(',');
  return parts
    .map((part) => Number(String(part).trim()))
    .filter((num) => Number.isInteger(num) && num > 0);
}

module.exports = { str, int, date, oneOf, flag, idList };
