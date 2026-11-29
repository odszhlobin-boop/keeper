'use strict';

/**
 * Демо-API KEEPER — запускает интерфейс на реальных данных без Firebird.
 *
 *   node tools/demo-api.js            # порт 8444
 *   node tools/demo-api.js --port 9000
 *
 * Данные берутся из tools/demo-data.json (собирается tools/make-demo-data.js из папки
 * с документами). Только чтение и админ-режим: изменения в ответе подтверждаются,
 * но никуда не сохраняются. Пароль админ-режима — DEMO_ADMIN_PASSWORD или adminODS.
 */

const fs = require('fs');
const path = require('path');
const express = require('express');

const DATA_PATH = path.join(__dirname, 'demo-data.json');
if (!fs.existsSync(DATA_PATH)) {
  console.error('Нет tools/demo-data.json. Соберите его:');
  console.error('  node tools/make-demo-data.js --dir "D:\\путь\\к\\документам"');
  process.exit(1);
}

const data = JSON.parse(fs.readFileSync(DATA_PATH, 'utf8'));
const PORT = Number(argValue('--port')) || Number(process.env.DEMO_PORT) || 8444;
const ADMIN_PASSWORD = process.env.DEMO_ADMIN_PASSWORD || 'adminODS';
const TOKEN = 'demo-token';
const STATE = { admin: false };

function argValue(name) {
  const index = process.argv.indexOf(name);
  return index > -1 ? process.argv[index + 1] : null;
}

// ---------------------------------------------------------------- состояние
const TODAY = new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00Z');

function daysBetween(isoDate) {
  if (!isoDate) return null;
  const target = new Date(`${isoDate}T00:00:00Z`);
  return Math.round((target - TODAY) / 86400000);
}

function validityOf(document) {
  if (document.isCancelled) return { state: 'cancelled', label: 'Снят', days: null };
  if (!document.validUntil) return { state: 'perpetual', label: 'Бессрочно', days: null };
  const days = daysBetween(document.validUntil);
  if (days < 0) return { state: 'expired', label: 'Просрочен', days };
  if (days <= 30) return { state: 'expiring', label: 'Истекает', days };
  return { state: 'active', label: 'Действует', days };
}

const SECTION_BY_ID = new Map(data.sections.map((section) => [section.id, section]));
const TAGS = new Map();
let tagId = 1;
for (const document of data.documents) {
  for (const tag of document.tags) {
    if (!TAGS.has(tag)) TAGS.set(tag, { id: tagId++, name: tag });
  }
}

function toListItem(document) {
  const section = SECTION_BY_ID.get(document.sectionId) || null;
  const validity = validityOf(document);
  return {
    id: document.id,
    regNumber: document.regNumber,
    title: document.title,
    annotation: document.annotation,
    section: section
      ? { id: section.id, name: section.name, path: section.path, color: section.color, isArchived: false }
      : null,
    docDate: document.docDate,
    effectiveDate: document.effectiveDate,
    validUntil: document.validUntil,
    isCancelled: document.isCancelled,
    validityState: validity.state,
    validityLabel: validity.label,
    validityDays: validity.days,
    filesCount: 1,
    mainFileId: document.id,
    rowVersion: 1,
    isDeleted: false,
    updatedAt: data.generatedAt,
    tags: document.tags.map((name) => TAGS.get(name)),
  };
}

function descendantSectionIds(rootId) {
  const ids = new Set([rootId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const section of data.sections) {
      if (section.parentId && ids.has(section.parentId) && !ids.has(section.id)) {
        ids.add(section.id);
        changed = true;
      }
    }
  }
  return ids;
}

function filterDocuments(query) {
  let items = data.documents.map(toListItem);

  if (query.sectionId) {
    const ids = descendantSectionIds(Number(query.sectionId));
    items = items.filter((item) => item.section && ids.has(item.section.id));
  }
  if (query.validity) items = items.filter((item) => item.validityState === query.validity);
  if (query.q) {
    const needle = String(query.q).toUpperCase();
    items = items.filter((item) => `${item.regNumber} ${item.title} ${item.tags.map((tag) => tag.name).join(' ')}`
      .toUpperCase().includes(needle));
  }

  const sort = query.sort || 'validUntil';
  const direction = String(query.order || 'asc').toLowerCase() === 'desc' ? -1 : 1;
  const key = {
    regNumber: (item) => item.regNumber,
    title: (item) => item.title,
    validUntil: (item) => item.validUntil || '9999-12-31',
    updatedAt: (item) => item.updatedAt || '',
  }[sort] || ((item) => item.validUntil || '9999-12-31');

  items.sort((a, b) => (key(a) > key(b) ? 1 : key(a) < key(b) ? -1 : 0) * direction);
  return items;
}

// ---------------------------------------------------------------- сервер
/** Транслитерация в ASCII: встроенный PDF-шрифт Helvetica кириллицу не содержит. */
const TRANSLIT = {
  А:'A', Б:'B', В:'V', Г:'G', Д:'D', Е:'E', Ё:'E', Ж:'Zh', З:'Z', И:'I', Й:'Y',
  К:'K', Л:'L', М:'M', Н:'N', О:'O', П:'P', Р:'R', С:'S', Т:'T', У:'U', Ф:'F',
  Х:'Kh', Ц:'Ts', Ч:'Ch', Ш:'Sh', Щ:'Shch', Ъ:'', Ы:'Y', Ь:'', Э:'E', Ю:'Yu', Я:'Ya',
  а:'a', б:'b', в:'v', г:'g', д:'d', е:'e', ё:'e', ж:'zh', з:'z', и:'i', й:'y',
  к:'k', л:'l', м:'m', н:'n', о:'o', п:'p', р:'r', с:'s', т:'t', у:'u', ф:'f',
  х:'kh', ц:'ts', ч:'ch', ш:'sh', щ:'shch', ъ:'', ы:'y', ь:'', э:'e', ю:'yu', я:'ya',
};

function ascii(value) {
  return String(value || '')
    .split('')
    .map((char) => (TRANSLIT[char] !== undefined ? TRANSLIT[char] : (/[\x20-\x7E]/.test(char) ? char : '?')))
    .join('')
    .replace(/\?{2,}/g, '?');
}
/** Минимальный валидный PDF для демонстрации встроенного просмотрщика. */
function buildDemoPdf(title, subtitle) {
  const escape = (value) => ascii(value).replace(/([()\\])/g, '\\$1');
  const content = [
    'BT',
    '/F1 22 Tf',
    '60 760 Td',
    `(${escape(title)}) Tj`,
    '/F1 13 Tf',
    '0 -32 Td',
    `(${escape(subtitle)}) Tj`,
    '/F1 11 Tf',
    '0 -28 Td',
    '(This is a demo PDF served by the KEEPER demo API.) Tj',
    '0 -18 Td',
    '(In production the viewer opens the real document from Firebird storage.) Tj',
    'ET',
  ].join('\n');

  const objects = [];
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[2] = '<< /Type /Pages /Kids [3 0 R] /Count 1 >>';
  objects[3] = '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>';
  objects[4] = `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`;
  objects[5] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';

  let pdf = '%PDF-1.4\n';
  const offsets = [];
  for (let i = 1; i <= 5; i += 1) {
    offsets[i] = Buffer.byteLength(pdf);
    pdf += `${i} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(pdf);
  pdf += 'xref\n0 6\n0000000000 65535 f \n';
  for (let i = 1; i <= 5; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}
const app = express();
app.use(express.json({ limit: '1mb' }));

function isAdmin(req) {
  return req.headers.authorization === `Bearer ${TOKEN}`;
}

app.get('/healthz', (_req, res) => {
  res.json({ status: 'ok', mode: 'demo', documents: data.documents.length });
});

app.get('/version', (_req, res) => {
  res.json({ version: '1.0.0-demo', build: 'demo', apiVersion: 'v1', mode: 'demo' });
});

app.get('/api/v1/documents', (req, res) => {
  const all = filterDocuments(req.query);
  const page = Math.max(1, Number(req.query._page) || 1);
  const limit = Math.min(200, Math.max(1, Number(req.query._limit) || 50));
  const slice = all.slice((page - 1) * limit, page * limit);
  res.setHeader('X-Total-Count', String(all.length));
  res.json(slice);
});

app.get('/api/v1/documents/checkRegNumber', (req, res) => {
  const reg = String(req.query.regNumber || '').toUpperCase();
  const taken = data.documents.some((document) => document.regNumber.toUpperCase() === reg);
  res.json({ available: !taken });
});

app.get('/api/v1/documents/expiring', (_req, res) => {
  const items = data.documents.map(toListItem);
  const expired = items.filter((item) => item.validityState === 'expired');
  const expiring = items.filter((item) => item.validityState === 'expiring');
  const upcoming = items.filter((item) => item.validityState === 'active' && item.validityDays <= 90);
  res.json({
    window: 90,
    counts: { expired: expired.length, expiring: expiring.length, upcoming: upcoming.length },
    expired,
    expiring,
    upcoming,
  });
});

app.get('/api/v1/documents/:id', (req, res) => {
  const document = data.documents.find((item) => item.id === Number(req.params.id));
  if (!document) return res.status(404).json({ error: 'Документ не найден', code: 'NOT_FOUND' });
  res.json({
    ...toListItem(document),
    keywords: null,
    notes: 'Демо-режим: данные собраны из папки ' + data.source,
    textInfo: { chars: 0, pages: 0, extractedAt: null },
    text: null,
    files: [{
      id: document.id,
      documentId: document.id,
      kind: 'MAIN',
      originalName: document.fileName,
      mime: 'application/pdf',
      sizeBytes: document.sizeBytes,
      sha256: null,
      uploadedAt: data.generatedAt,
    }],
    history: [{
      id: 1,
      at: data.generatedAt,
      isAdmin: true,
      action: 'IMPORT_DOCUMENT',
      entity: 'DOCUMENT',
      entityId: document.id,
      payload: { source: document.fileName, demo: true },
    }],
  });
});

/** Счётчик документов для узла дерева. */
function sectionCounts() {
  const counts = new Map();
  for (const document of data.documents) {
    if (document.isCancelled) continue;
    counts.set(document.sectionId, (counts.get(document.sectionId) || 0) + 1);
  }
  return counts;
}

function sectionsWithCounts() {
  const counts = sectionCounts();
  return data.sections.map((section) => ({ ...section, documentsCount: counts.get(section.id) || 0 }));
}

app.get('/api/v1/reference/bundle', (_req, res) => {
  res.json({
    sections: sectionsWithCounts(),
    tags: [...TAGS.values()],
    sectionColors: ['#0f6cbd', '#7719aa', '#bc4b09', '#0e700e', '#5c0e6c', '#0078d4', '#004377', '#45586c'],
    sectionIcons: ['radio', 'bolt', 'shield', 'wrench', 'book-open', 'ruler', 'layers', 'settings'],
  });
});

app.get('/api/v1/reference/sections', (_req, res) => res.json(sectionsWithCounts()));

app.get('/api/v1/stats/summary', (_req, res) => {
  const items = data.documents.map(toListItem);
  const counts = { expired: 0, expiring: 0, active: 0, perpetual: 0, cancelled: 0 };
  for (const item of items) counts[item.validityState] += 1;
  const nearest = items
    .filter((item) => item.validUntil && item.validityDays !== null && item.validityDays >= 0)
    .sort((a, b) => (a.validUntil > b.validUntil ? 1 : -1))[0];
  res.json({
    total: items.length,
    validity: counts,
    nearestValidUntil: nearest ? nearest.validUntil : null,
    files: { count: items.length, bytes: data.documents.reduce((sum, document) => sum + document.sizeBytes, 0) },
    sections: data.sections.length,
  });
});

app.get('/api/v1/admin/session', (req, res) => res.json({ admin: STATE.admin && isAdmin(req) }));

app.post('/api/v1/admin/elevate', (req, res) => {
  if (String(req.body.password || '') !== ADMIN_PASSWORD) {
    return res.status(403).json({ error: 'Неверный пароль', code: 'INVALID_PASSWORD' });
  }
  STATE.admin = true;
  res.json({ admin: true, token: TOKEN, expiresIn: '8h' });
});

app.post('/api/v1/admin/drop', (_req, res) => { STATE.admin = false; res.json({ admin: false }); });
app.put('/api/v1/admin/password', (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'Включите режим администратора', code: 'FORBIDDEN' });
  res.json({ ok: true, demo: true });
});

app.get('/api/v1/admin/audit', (req, res) => {
  const items = data.documents.slice(0, 50).map((document, index) => ({
    id: index + 1,
    at: data.generatedAt,
    ip: null,
    isAdmin: true,
    action: 'IMPORT_DOCUMENT',
    entity: 'DOCUMENT',
    entityId: document.id,
    documentId: document.id,
    payload: { source: document.fileName },
  }));
  res.json({ items, total: items.length, page: 1, limit: 50 });
});

app.get('/api/v1/files/:id', (req, res) => {
  const document = data.documents.find((item) => item.id === Number(req.params.id));
  if (!document) return res.status(404).json({ error: 'Файл не найден', code: 'NOT_FOUND' });
  const pdf = buildDemoPdf(document.regNumber, document.title.slice(0, 70));
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Length', String(pdf.length));
  res.setHeader('Content-Disposition', "inline; filename=demo.pdf");
  res.end(pdf);
});

// изменения в демо не сохраняются — подтверждаем, чтобы интерфейс не падал
app.use('/api/v1', (req, res, next) => {
  if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method)) {
    if (!isAdmin(req)) return res.status(403).json({ error: 'Включите режим администратора', code: 'FORBIDDEN' });
    return res.json({ ok: true, demo: true });
  }
  next();
});

app.use('/api', (_req, res) => res.status(404).json({ error: 'Адрес API не найден', code: 'NOT_FOUND' }));

app.listen(PORT, '127.0.0.1', () => {
  console.log('');
  console.log('  KEEPER · демо-режим');
  console.log(`  API:  http://127.0.0.1:${PORT}/api/v1`);
  console.log(`  данные: ${data.documents.length} документов из ${data.source}`);
  console.log(`  пароль админ-режима: ${ADMIN_PASSWORD}`);
  console.log('');
});
