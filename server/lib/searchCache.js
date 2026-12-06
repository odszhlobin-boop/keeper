'use strict';

/**
 * Небольшой кэш результатов поиска: повторные запросы (и подгрузка ленты
 * при прокрутке) не пересканируют текст документов заново.
 * Живёт в памяти процесса; любая запись в картотеку сбрасывает его целиком.
 */

const TTL_MS = 60 * 1000;
const LIMIT = 100;

/** @type {Map<string, { at: number, value: unknown }>} */
const store = new Map();

function key(parts) {
  return JSON.stringify(parts);
}

function get(cacheKey) {
  const entry = store.get(cacheKey);
  if (!entry) return null;
  if (Date.now() - entry.at > TTL_MS) {
    store.delete(cacheKey);
    return null;
  }
  return entry.value;
}

function set(cacheKey, value) {
  if (store.size >= LIMIT) {
    const oldest = store.keys().next().value;
    if (oldest !== undefined) store.delete(oldest);
  }
  store.set(cacheKey, { at: Date.now(), value });
}

function clear() {
  store.clear();
}

module.exports = { key, get, set, clear, TTL_MS, LIMIT };
