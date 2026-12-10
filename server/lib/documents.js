'use strict';

const db = require('./db');
const { buildSearchText, parseQuery, matchClause, normalize } = require('./search');
const { todayISO, daysBetweenISO } = require('./dates');

/**
 * Картотека документов со сроком действия.
 * Состояние документа выводится из дат, а не хранится вручную:
 *   cancelled — снят досрочно
 *   expired   — срок действия истёк
 *   expiring  — истекает в ближайшие EXPIRING_DAYS дней
 *   active    — действует
 *   perpetual — срок не ограничен
 */

const EXPIRING_DAYS = 30;
const EXPIRING_SOON_DAYS = 90;

const VALIDITY_LABELS = {
  cancelled: 'Снят',
  expired: 'Просрочен',
  expiring: 'Истекает',
  active: 'Действует',
  perpetual: 'Бессрочно',
};

const SELECT_BASE = `
  SELECT D.ID, D.REG_NUMBER, D.TITLE, D.SECTION_ID,
         D.DOC_DATE, D.EFFECTIVE_DATE, D.VALID_UNTIL, D.IS_CANCELLED,
         D.NOTES, D.ROW_VERSION, D.IS_DELETED, D.CREATED_AT, D.UPDATED_AT,
         S.NAME AS SECTION_NAME, S.PATH AS SECTION_PATH, S.COLOR AS SECTION_COLOR,
         S.IS_ARCHIVED AS SECTION_ARCHIVED, S.IS_HIDDEN AS SECTION_HIDDEN,
         (SELECT COUNT(*) FROM DOC_FILES F
           WHERE F.DOCUMENT_ID = D.ID AND F.IS_DELETED = 0) AS FILES_COUNT,
         (SELECT FIRST 1 F.ID FROM DOC_FILES F
           WHERE F.DOCUMENT_ID = D.ID AND F.IS_DELETED = 0
           ORDER BY CASE F.KIND WHEN 'MAIN' THEN 0 WHEN 'VALIDITY' THEN 2 ELSE 1 END, F.ID) AS MAIN_FILE_ID,
         (SELECT FIRST 1 F.ORIGINAL_NAME FROM DOC_FILES F
           WHERE F.DOCUMENT_ID = D.ID AND F.IS_DELETED = 0
           ORDER BY CASE F.KIND WHEN 'MAIN' THEN 0 WHEN 'VALIDITY' THEN 2 ELSE 1 END, F.ID) AS MAIN_FILE_NAME,
         (SELECT FIRST 1 F.MIME FROM DOC_FILES F
           WHERE F.DOCUMENT_ID = D.ID AND F.IS_DELETED = 0
           ORDER BY CASE F.KIND WHEN 'MAIN' THEN 0 WHEN 'VALIDITY' THEN 2 ELSE 1 END, F.ID) AS MAIN_FILE_MIME
    FROM DOCUMENTS D
    LEFT JOIN SECTIONS S ON S.ID = D.SECTION_ID`;

const SORT_FIELDS = {
  regNumber: 'D.REG_NUMBER',
  title: 'D.TITLE',
  validUntil: 'D.VALID_UNTIL',
  effectiveDate: 'D.EFFECTIVE_DATE',
  updatedAt: 'D.UPDATED_AT',
};

/**
 * DATE из Firebird драйвер отдаёт как Date в локальной зоне. Через toISOString()
 * при положительном смещении (Минск, +3) дата уезжала на день назад, поэтому
 * собираем строку из локальных частей.
 */
function toISODate(value) {
  if (!value) return null;
  if (value instanceof Date) {
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, '0');
    const day = String(value.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
  return String(value).slice(0, 10);
}

function toTimestamp(value) {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : String(value);
}

/** Срок действия: состояние и остаток/просрочка в днях. */
function validityOf(validUntil, isCancelled) {
  if (Number(isCancelled) === 1) return { state: 'cancelled', days: null };
  if (!validUntil) return { state: 'perpetual', days: null };
  const days = daysBetweenISO(todayISO(), validUntil);
  if (days === null) return { state: 'perpetual', days: null };
  if (days < 0) return { state: 'expired', days };
  if (days <= EXPIRING_DAYS) return { state: 'expiring', days };
  return { state: 'active', days };
}

function toListItem(row) {
  const validUntil = toISODate(row.valid_until);
  const validity = validityOf(validUntil, row.is_cancelled);
  return {
    id: Number(row.id),
    regNumber: row.reg_number || '',
    title: row.title,
    section: row.section_id
      ? {
        id: Number(row.section_id),
        name: row.section_name,
        path: row.section_path,
        color: row.section_color,
        isArchived: Number(row.section_archived) === 1,
      }
      : null,
    docDate: toISODate(row.doc_date),
    effectiveDate: toISODate(row.effective_date),
    validUntil,
    isCancelled: Number(row.is_cancelled) === 1,
    validityState: validity.state,
    validityLabel: VALIDITY_LABELS[validity.state],
    validityDays: validity.days,
    filesCount: row.files_count == null ? 0 : Number(row.files_count),
    mainFileId: row.main_file_id == null ? null : Number(row.main_file_id),
    mainFileName: row.main_file_name || null,
    mainFileMime: row.main_file_mime || null,
    rowVersion: Number(row.row_version),
    isDeleted: Number(row.is_deleted) === 1,
    updatedAt: toTimestamp(row.updated_at),
  };
}

function buildWhere(query, isAdmin) {
  const clauses = ['D.IS_DELETED = ?'];
  const params = [query.trash ? 1 : 0];
  if (query.archive) clauses.push('S.IS_ARCHIVED = 1');
  else clauses.push('(S.IS_ARCHIVED = 0 OR S.IS_ARCHIVED IS NULL)');

  if (!isAdmin) clauses.push('(S.IS_HIDDEN = 0 OR S.IS_HIDDEN IS NULL)');

  // Отбор по состоянию срока действия
  switch (query.validity) {
    case 'expired':
      clauses.push('D.IS_CANCELLED = 0 AND D.VALID_UNTIL IS NOT NULL AND D.VALID_UNTIL < CURRENT_DATE');
      break;
    case 'expiring':
      clauses.push('D.IS_CANCELLED = 0 AND D.VALID_UNTIL >= CURRENT_DATE AND D.VALID_UNTIL <= DATEADD(30 DAY TO CURRENT_DATE)');
      break;
    case 'active':
      clauses.push('D.IS_CANCELLED = 0 AND (D.VALID_UNTIL IS NULL OR D.VALID_UNTIL > DATEADD(30 DAY TO CURRENT_DATE))');
      break;
    case 'perpetual':
      clauses.push('D.IS_CANCELLED = 0 AND D.VALID_UNTIL IS NULL');
      break;
    case 'cancelled':
      clauses.push('D.IS_CANCELLED = 1');
      break;
    default:
      break;
  }

  if (query.sectionId) {
    clauses.push('(S.ID = ? OR S.PATH STARTING WITH ?)');
    params.push(query.sectionId, `${query.sectionPath || ''}/`);
  }

  if (query.docDateFrom) {
    clauses.push('D.DOC_DATE >= ?');
    params.push(query.docDateFrom);
  }
  if (query.docDateTo) {
    clauses.push('D.DOC_DATE <= ?');
    params.push(query.docDateTo);
  }
  if (query.q) {
    // Запрос разбирается на слова и фразы: каждое слово должно встретиться
    // (где угодно в документе), фраза — целиком, «-слово» — исключает.
    const scope = query.scope === 'meta' ? 'meta' : 'full';
    const { terms, phrases, excluded } = parseQuery(query.q);

    for (const value of [...terms, ...phrases]) {
      const clause = matchClause(value, scope);
      clauses.push(clause.sql);
      params.push(...clause.params);
    }
    for (const value of excluded) {
      const clause = matchClause(value, scope);
      clauses.push(`NOT (${clause.sql})`);
      params.push(...clause.params);
    }
  }

  return { sql: ' WHERE ' + clauses.join(' AND '), params };
}

async function listDocuments(query, isAdmin) {
  // Раздел показывает и документы подразделов: для этого нужен его путь
  // («5» → потомки «5/7»), клиент присылает только id.
  if (query.sectionId && !query.sectionPath) {
    const section = await db.queryOne('SELECT PATH FROM SECTIONS WHERE ID = ?', [query.sectionId]);
    query = {
      ...query,
      sectionPath: section ? String(section.path) : String(query.sectionId),
    };
  }

  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(200, Math.max(1, Number(query.limit) || 50));
  const offset = (page - 1) * limit;

  const where = buildWhere(query, isAdmin);
  const countRow = await db.queryOne(
    `SELECT COUNT(*) AS CNT FROM DOCUMENTS D
       LEFT JOIN SECTIONS S ON S.ID = D.SECTION_ID${where.sql}`,
    where.params
  );
  const total = Number(countRow.cnt);

  const sortColumn = SORT_FIELDS[query.sort] || 'D.REG_NUMBER';
  const direction = String(query.order || 'asc').toLowerCase() === 'desc' ? 'DESC' : 'ASC';
  // бессрочные и без номера — всегда в конце при сортировке по этим полям
  const nullsLast = (sortColumn === 'D.VALID_UNTIL' || sortColumn === 'D.REG_NUMBER')
    ? sortColumn + ' IS NULL, '
    : '';

  // Поиск: сначала документы, где слово запроса есть в номере, затем — где
  // в названии (чем больше слов совпало, тем выше), остальные — по тексту.
  const search = query.q ? parseQuery(query.q) : { terms: [], phrases: [], excluded: [] };
  const searchWords = [...search.terms, ...search.phrases].map((word) => normalize(word));
  const byRelevance = searchWords.length > 0 && (!query.sort || query.sort === 'relevance');

  let orderSql;
  let orderParams = [];
  if (byRelevance) {
    const regScore = searchWords.map(() => '(CASE WHEN UPPER(D.REG_NUMBER) CONTAINING ? THEN 1 ELSE 0 END)').join(' + ');
    const titleScore = searchWords.map(() => '(CASE WHEN UPPER(D.TITLE) CONTAINING ? THEN 1 ELSE 0 END)').join(' + ');
    orderSql = `(${regScore}) DESC, (${titleScore}) DESC, D.REG_NUMBER, D.ID`;
    orderParams = [...searchWords, ...searchWords];
  } else {
    orderSql = `${nullsLast}${sortColumn} ${direction}, D.ID`;
  }

  const rows = await db.query(
    `${SELECT_BASE}${where.sql} ORDER BY ${orderSql} ROWS ? TO ?`,
    [...where.params, ...orderParams, offset + 1, offset + limit]
  );

  const items = rows.map(toListItem);

  // Откуда совпадение: номер, название или только текст документа.
  if (searchWords.length > 0) {
    for (const item of items) {
      const reg = normalize(item.regNumber || '');
      const title = normalize(item.title || '');
      const inReg = searchWords.some((word) => reg.includes(word));
      const inTitle = searchWords.some((word) => title.includes(word));
      item.matchType = inReg ? 'number' : inTitle ? 'title' : 'text';
    }
  }

  return { items, total, page, limit };
}

async function getDocument(id) {
  const row = await db.queryOne(`${SELECT_BASE} WHERE D.ID = ?`, [id]);
  if (!row) return null;
  const item = toListItem(row);

  const [files, history] = await Promise.all([
    db.query(
      `SELECT ID, KIND, ORIGINAL_NAME, MIME, SIZE_BYTES, SHA256, UPLOADED_AT
         FROM DOC_FILES WHERE DOCUMENT_ID = ? AND IS_DELETED = 0
        ORDER BY CASE KIND WHEN 'MAIN' THEN 0 ELSE 1 END, UPLOADED_AT DESC`,
      [id]
    ),
    db.query(
      `SELECT ID, AT_TS, IP, IS_ADMIN, ACT, ENTITY, ENTITY_ID, PAYLOAD
         FROM AUDIT_LOG WHERE DOCUMENT_ID = ? ORDER BY AT_TS DESC ROWS 50`,
      [id]
    ),
  ]);

  const textRow = await db.queryOne(
    'SELECT CHAR_COUNT, PAGE_COUNT, EXTRACTED_AT FROM DOC_TEXT WHERE DOCUMENT_ID = ?',
    [id]
  );

  return {
    ...item,
    notes: row.notes,
    textInfo: {
      chars: textRow ? Number(textRow.char_count) : 0,
      pages: textRow ? Number(textRow.page_count) : 0,
      extractedAt: textRow && textRow.extracted_at
        ? (textRow.extracted_at instanceof Date ? textRow.extracted_at.toISOString() : textRow.extracted_at)
        : null,
    },
    files: files.map((file) => ({
      id: Number(file.id),
      kind: file.kind,
      originalName: file.original_name,
      mime: file.mime,
      sizeBytes: Number(file.size_bytes),
      sha256: file.sha256,
      uploadedAt: toTimestamp(file.uploaded_at),
    })),
    history: history.map((entry) => ({
      id: Number(entry.id),
      at: toTimestamp(entry.at_ts),
      ip: entry.ip,
      isAdmin: Number(entry.is_admin) === 1,
      action: entry.act,
      entity: entry.entity,
      entityId: entry.entity_id == null ? null : Number(entry.entity_id),
      payload: entry.payload ? safeJson(entry.payload) : null,
    })),
  };
}

function safeJson(text) {
  try {
    return JSON.parse(text);
  } catch (error) {
    return text;
  }
}

const VALIDITY_BUCKETS = ['expired', 'expiring', 'upcoming'];

/**
 * Условия отбора по бакету срока. Общие ограничения (не удалён, не снят,
 * раздел виден) добавляются отдельно, чтобы не дублировать их в каждом SQL.
 */
function bucketClause(bucket, windowDays) {
  switch (bucket) {
    case 'expired':
      return { sql: 'D.VALID_UNTIL < CURRENT_DATE', params: [] };
    case 'expiring':
      return {
        sql: 'D.VALID_UNTIL >= CURRENT_DATE AND D.VALID_UNTIL <= DATEADD(30 DAY TO CURRENT_DATE)',
        params: [],
      };
    case 'upcoming':
      return {
        sql: 'D.VALID_UNTIL > DATEADD(30 DAY TO CURRENT_DATE) AND D.VALID_UNTIL <= DATEADD(? DAY TO CURRENT_DATE)',
        params: [windowDays],
      };
    default:
      return null;
  }
}

const VALIDITY_BASE = `
  D.IS_DELETED = 0
  AND D.IS_CANCELLED = 0
  AND D.VALID_UNTIL IS NOT NULL
  AND (S.IS_HIDDEN = 0 OR S.IS_HIDDEN IS NULL)
  AND (S.IS_ARCHIVED = 0 OR S.IS_ARCHIVED IS NULL)`;

/**
 * Документы, у которых срок истекает в ближайшие дни или уже истёк.
 * Постранично по бакету: на тысячах записей не тянем весь список сразу.
 */
async function validityQueue({
  windowDays = EXPIRING_SOON_DAYS,
  bucket = 'expired',
  page = 1,
  limit = 50,
} = {}) {
  const currentBucket = VALIDITY_BUCKETS.includes(bucket) ? bucket : 'expired';
  const clause = bucketClause(currentBucket, windowDays);
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(200, Math.max(1, Number(limit) || 50));
  const offset = (safePage - 1) * safeLimit;

  const countsRow = await db.queryOne(
    `SELECT
       SUM(CASE WHEN ${bucketClause('expired', windowDays).sql} THEN 1 ELSE 0 END) AS EXPIRED,
       SUM(CASE WHEN ${bucketClause('expiring', windowDays).sql} THEN 1 ELSE 0 END) AS EXPIRING,
       SUM(CASE WHEN ${bucketClause('upcoming', windowDays).sql} THEN 1 ELSE 0 END) AS UPCOMING
     FROM DOCUMENTS D
     LEFT JOIN SECTIONS S ON S.ID = D.SECTION_ID
    WHERE ${VALIDITY_BASE}`,
    [...bucketClause('upcoming', windowDays).params]
  );

  const totalRow = await db.queryOne(
    `SELECT COUNT(*) AS CNT FROM DOCUMENTS D
       LEFT JOIN SECTIONS S ON S.ID = D.SECTION_ID
      WHERE ${VALIDITY_BASE} AND ${clause.sql}`,
    clause.params
  );

  const rows = await db.query(
    `${SELECT_BASE}
      WHERE ${VALIDITY_BASE} AND ${clause.sql}
     ORDER BY D.VALID_UNTIL ASC, D.ID
     ROWS ? TO ?`,
    [...clause.params, offset + 1, offset + safeLimit]
  );

  return {
    window: windowDays,
    bucket: currentBucket,
    counts: {
      expired: Number(countsRow.expired || 0),
      expiring: Number(countsRow.expiring || 0),
      upcoming: Number(countsRow.upcoming || 0),
    },
    items: rows.map(toListItem),
    total: Number(totalRow.cnt),
    page: safePage,
    limit: safeLimit,
  };
}

/** Полнотекстовый поисковый текст: пересобирается при изменении карточки. */
async function rebuildSearchText(documentId) {
  const row = await db.queryOne(
    `SELECT D.ID, D.REG_NUMBER, D.TITLE,
            S.NAME AS SECTION_NAME
       FROM DOCUMENTS D
       LEFT JOIN SECTIONS S ON S.ID = D.SECTION_ID
      WHERE D.ID = ?`,
    [documentId]
  );
  if (!row) return;

  // имена вложений тоже ищем: «Belgee_X50plus…xlsx» находится по «belgee»
  const files = await db.query(
    `SELECT ORIGINAL_NAME FROM DOC_FILES
      WHERE DOCUMENT_ID = ? AND IS_DELETED = 0
      ORDER BY ID`,
    [documentId]
  );

  const text = buildSearchText({
    regNumber: row.reg_number || '',
    title: row.title,
    sectionName: row.section_name,
    fileNames: files.map((file) => file.original_name).join(' | '),
  });

  await db.execute('UPDATE DOCUMENTS SET SEARCH_TEXT = ? WHERE ID = ?', [text, documentId]);
}

/** Сохраняет извлечённый текст. Пустой текст фиксируется как «нет текстового слоя». */
async function saveDocumentText(documentId, extraction) {
  await db.execute('DELETE FROM DOC_TEXT WHERE DOCUMENT_ID = ?', [documentId]);
  await db.execute(
    `INSERT INTO DOC_TEXT (DOCUMENT_ID, CONTENT, CHAR_COUNT, PAGE_COUNT)
     VALUES (?, ?, ?, ?)`,
    [documentId, extraction.text || '', extraction.chars || 0, extraction.pages || 0]
  );

  // Текст по страницам: нужен для перехода к найденному месту в просмотрщике.
  const pageTexts = Array.isArray(extraction.pageTexts) ? extraction.pageTexts : null;
  if (pageTexts && pageTexts.length > 0) {
    await saveDocumentPages(documentId, pageTexts);
  }
}

/** Перезаписывает постраничный текст (до 8000 символов на страницу). */
async function saveDocumentPages(documentId, pageTexts) {
  await db.execute('DELETE FROM DOC_TEXT_PAGES WHERE DOCUMENT_ID = ?', [documentId]);
  for (let index = 0; index < pageTexts.length; index += 1) {
    const text = String(pageTexts[index] || '').slice(0, 8000);
    if (!text.trim()) continue;
    await db.execute(
      'INSERT INTO DOC_TEXT_PAGES (DOCUMENT_ID, PAGE_NO, CONTENT) VALUES (?, ?, ?)',
      [documentId, index + 1, text]
    );
  }
}

/**
 * Где в документе встречается запрос: страницы и фрагменты.
 * Ищем по постраничному тексту теми же правилами, что и в реестре:
 * все слова должны встретиться, «ё» и «е» равнозначны.
 */
async function findInDocument(documentId, rawQuery) {
  const { terms, phrases } = parseQuery(rawQuery);
  // в извлечённом тексте переносы теряют дефисы: «свинцово-кислотные»
  // приходит как «свинцовокислотные», поэтому и запрос, и текст склеиваем
  const words = [...terms, ...phrases]
    .map((word) => foldKeepLength(word).replace(/[–—−-]/g, '').replace(/\s+/g, ''))
    .filter(Boolean);
  if (words.length === 0) return { pageCount: 0, total: 0, matches: [] };

  const rows = await db.query(
    `SELECT PAGE_NO, CONTENT FROM DOC_TEXT_PAGES
      WHERE DOCUMENT_ID = ? ORDER BY PAGE_NO`,
    [documentId]
  );

  const matches = [];
  for (const row of rows) {
    const original = String(row.content || '');
    if (!original) continue;

    const { text: searchable, map } = buildGlue(original);
    if (!words.every((word) => searchable.includes(word))) continue;

    const first = words[0];
    const at = searchable.indexOf(first);
    if (at < 0) continue;

    // сниппет берём из исходного текста: индексы склеенной строки
    // переводим обратно через карту
    const fromAt = Math.max(0, at - 60);
    const toAt = Math.min(searchable.length - 1, at + first.length + 80);
    const from = map[fromAt] ?? 0;
    const to = (map[toAt] ?? original.length - 1) + 1;
    const snippet = (from > 0 ? '…' : '')
      + original.slice(from, to).replace(/\s+/g, ' ').trim()
      + (to < original.length ? '…' : '');

    matches.push({ page: Number(row.page_no), snippet });
    if (matches.length >= 200) break;
  }

  const countRow = await db.queryOne(
    'SELECT COUNT(*) AS CNT FROM DOC_TEXT_PAGES WHERE DOCUMENT_ID = ?',
    [documentId]
  );

  return {
    pageCount: countRow ? Number(countRow.cnt) : 0,
    total: matches.length,
    matches,
  };
}

/** Верхний регистр и «е» вместо «ё» без изменения длины строки. */
function foldKeepLength(value) {
  return String(value || '').toUpperCase().replace(/Ё/g, 'Е');
}

/**
 * Строка для сравнения и карта её индексов к исходному тексту.
 * Дефис внутри слова или на переносе выбрасывается вместе с пробелами после
 * него, пробелы сжимаются. Так «свинцово-кислотные», «свинцово-\nкислотные»
 * и «свинцовокислотные» становятся одной строкой.
 */
function buildGlue(value) {
  const src = String(value || '').replace(/\u00ad/g, '');
  const upper = foldKeepLength(src);
  let text = '';
  const map = [];
  let pendingSpace = false;

  for (let index = 0; index < upper.length; index += 1) {
    const char = upper[index];

    if (/[–—−-]/.test(char)) {
      let next = index + 1;
      while (next < upper.length && /\s/.test(upper[next])) next += 1;
      if (next < upper.length && /[А-ЯЁA-Z0-9]/.test(upper[next])) {
        index = next - 1; // дефис и пробелы после него убираем
        continue;
      }
      pendingSpace = true;
      continue;
    }
    if (/\s/.test(char)) {
      pendingSpace = true;
      continue;
    }
    if (pendingSpace && text.length > 0) {
      text += ' ';
      map.push(index);
    }
    pendingSpace = false;
    text += char;
    map.push(index);
  }

  return { text: text.trim(), map };
}

/** Фрагмент текста для показа в карточке. */
async function documentTextPreview(documentId, limit = 4000) {
  // Длина фрагмента — литерал, а не параметр: Firebird не выводит тип в «FOR ?»
  // и отвечает «Data type unknown» (SQL error -804).
  // CAST в VARCHAR обязателен: node-firebird отдаёт BLOB не строкой, а функцией-
  // читателем, и без приведения предпросмотр приходил пустым.
  const size = Math.max(1, Math.min(40000, Math.trunc(limit) || 4000));
  const row = await db.queryOne(
    `SELECT CAST(SUBSTRING(CONTENT FROM 1 FOR ${size}) AS VARCHAR(${size})) AS PREVIEW,
            CHAR_COUNT, PAGE_COUNT
       FROM DOC_TEXT WHERE DOCUMENT_ID = ?`,
    [documentId]
  );
  if (!row) return null;
  const preview = typeof row.preview === 'string' ? row.preview : '';
  return {
    preview,
    chars: Number(row.char_count),
    pages: Number(row.page_count),
  };
}

module.exports = {
  listDocuments,
  getDocument,
  validityQueue,
  rebuildSearchText,
  saveDocumentText,
  saveDocumentPages,
  findInDocument,
  toISODate,
};