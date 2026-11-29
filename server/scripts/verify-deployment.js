'use strict';

/**
 * Быстрая проверка живого развёртывания: админ-вход, создание карточки с файлом,
 * продление срока с основанием, поиск, снятие/возврат, выгрузка Excel, удаление.
 * Данные после прогона удаляются (purge), база остаётся чистой.
 */

const fs = require('fs');
const path = require('path');

const BASE = process.env.KEEPER_URL || 'http://127.0.0.1:8444';
const API = BASE + '/api/v1';
const PASSWORD = process.env.KEEPER_ADMIN_PASSWORD || 'adminODS';

// имя с кириллицей, пробелами, «№» и скобками — проверка кодировки на всём пути
const CYRILLIC_NAME = 'Инструкция по охране труда (проверка) №7.pdf';

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok, detail: detail || '' });
  console.log((ok ? 'OK   ' : 'FAIL ') + name + (detail ? ' — ' + detail : ''));
}

async function json(response) {
  const text = await response.text();
  try { return JSON.parse(text); } catch { return { raw: text.slice(0, 200) }; }
}

(async () => {
  // 0.1 PWA: манифест, иконки и сервис-воркер должны отдаваться
  const manifestResponse = await fetch(BASE + '/manifest.webmanifest');
  const manifest = await manifestResponse.json().catch(() => ({}));
  const iconSizes = (manifest.icons || []).map((icon) => icon.sizes).join(' ');
  check(
    'PWA: манифест и иконки',
    manifestResponse.ok
      && Boolean(manifest.name)
      && /192x192/.test(iconSizes)
      && /512x512/.test(iconSizes),
    manifest.name + ' · ' + iconSizes,
  );
  const swResponse = await fetch(BASE + '/sw.js');
  check('PWA: сервис-воркер', swResponse.ok, 'status=' + swResponse.status);

  // 0. готовность
  const ready = await fetch(BASE + '/readyz').then(json);
  check('Firebird доступна', ready.status === 'ready', JSON.stringify(ready.checks || {}));

  // 1. вход в админ-режим
  const login = await fetch(API + '/admin/elevate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: PASSWORD }),
  }).then(json);
  const token = login.token;
  check('вход admin-режима', Boolean(token), token ? 'token получен' : JSON.stringify(login));
  if (!token) return finish();
  const auth = { Authorization: 'Bearer ' + token };

  // 2. раздел для тестовой карточки
  const sections = await fetch(API + '/reference/bundle').then(json);
  const section = sections.sections && sections.sections[0];
  check('справочник разделов', Boolean(section), section && section.name);

  // 3. создание карточки с файлом
  const pdfPath = process.argv[2];
  const form = new FormData();
  form.append('regNumber', 'TEST-' + Date.now());
  form.append('title', 'Проверка развёртывания');
  form.append('sectionId', String(section.id));
  form.append('validUntil', new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10));
  if (pdfPath) {
    const buffer = fs.readFileSync(pdfPath);
    form.append('file', new Blob([buffer], { type: 'application/pdf' }), CYRILLIC_NAME);
  }
  const created = await fetch(API + '/documents', { method: 'POST', headers: auth, body: form }).then(json);
  check('создание карточки с PDF', Boolean(created.id), created.id ? 'id=' + created.id : JSON.stringify(created).slice(0, 200));
  if (!created.id) return finish();

  const id = created.id;

  // 4. карточка читается целиком
  const card = await fetch(API + '/documents/' + id).then(json);
  check('карточка: файл и состояние', card.files && card.files.length === 1 && card.validityState === 'active',
    'файлов=' + (card.files || []).length + ', состояние=' + card.validityState);

  // 4.1 кириллица в имени файла: база и заголовок скачивания
  const savedName = card.files && card.files[0] ? card.files[0].originalName : '';
  check('кириллица в имени файла (база)', savedName === CYRILLIC_NAME, savedName || 'имя пустое');
  if (card.files && card.files[0]) {
    const download = await fetch(API + '/files/' + card.files[0].id + '?download=1');
    const header = download.headers.get('content-disposition') || '';
    const match = /filename\*=UTF-8''([^;]+)/.exec(header);
    const fromHeader = match ? decodeURIComponent(match[1]) : '(нет filename*)';
    check('кириллица в имени файла (скачивание)', fromHeader === CYRILLIC_NAME, fromHeader);
  }

  // 5. продление срока с основанием и сканом
  const renewal = new FormData();
  renewal.append('validUntil', new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10));
  renewal.append('note', 'Продлено приказом №1 (проверка)');
  if (pdfPath) {
    renewal.append('file', new Blob([fs.readFileSync(pdfPath)], { type: 'application/pdf' }), 'osnovanie.pdf');
  }
  const extended = await fetch(API + '/documents/' + id + '/validity', { method: 'POST', headers: auth, body: renewal }).then(json);
  check('продление срока с основанием', Boolean(extended.validUntil), 'срок=' + extended.validUntil);

  // 6. поиск по номеру
  const found = await fetch(API + '/documents?q=' + encodeURIComponent(created.regNumber)).then(json);
  check('поиск по номеру', Array.isArray(found) && found.some((item) => item.id === id), 'найдено=' + (Array.isArray(found) ? found.length : 0));

  // 7. снятие и возврат
  const cancelled = await fetch(API + '/documents/' + id + '/cancel', {
    method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: 'проверка развёртывания' }),
  }).then(json);
  check('снятие документа', cancelled.validityState === 'cancelled', 'состояние=' + cancelled.validityState);
  const reinstated = await fetch(API + '/documents/' + id + '/reinstate', {
    method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({}),
  }).then(json);
  check('возврат в действие', reinstated.validityState === 'active', 'состояние=' + reinstated.validityState);

  // 8. выгрузка Excel
  const xlsx = await fetch(API + '/export/documents.xlsx');
  const bytes = await xlsx.arrayBuffer();
  check('выгрузка Excel', xlsx.ok && bytes.byteLength > 5000,
    xlsx.status + ', ' + Math.round(bytes.byteLength / 1024) + ' КБ');

  // 9. чистота: удаляем тестовую карточку окончательно
  const purged = await fetch(API + '/documents/' + id + '/purge', { method: 'DELETE', headers: auth });
  check('удаление тестовой карточки', purged.ok, 'status=' + purged.status);

  finish();
})().catch((error) => {
  console.error('ОШИБКА:', error.message);
  process.exit(1);
});

function finish() {
  const failed = results.filter((item) => !item.ok);
  console.log('\n' + (failed.length === 0 ? 'ВСЁ ЗЕЛЁНОЕ' : 'ПРОВАЛОВ: ' + failed.length) + ' из ' + results.length);
  process.exit(failed.length === 0 ? 0 : 1);
}
