'use strict';

const db = require('./db');
const { buildSearchText } = require('./search');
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
  SELECT D.ID, D.REG_NUMBER, D.TITLE, D.ANNOTATION, D.SECTION_ID,
         D.DOC_DATE, D.EFFECTIVE_DATE, D.VALID_UNTIL, D.IS_CANCELLED,
         D.KEYWORDS, D.NOTES, D.ROW_VERSION, D.IS_DELETED, D.CREATED_AT, D.UPDATED_AT,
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
    annotation: row.annotation,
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
    tags: [],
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

  if (query.tagIds && query.tagIds.length > 0) {
    const placeholders = query.tagIds.map(() => '?').join(', ');
    clauses.push(
      `EXISTS (SELECT 1 FROM DOC_TAGS DT WHERE DT.DOCUMENT_ID = D.ID AND DT.TAG_ID IN (${placeholders}))`
    );
    params.push(...query.tagIds);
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
    // ищем и в атрибутах карточки, и в извлечённом тексте файлов
    clauses.push(`(D.SEARCH_TEXT CONTAINING ? OR EXISTS (
        SELECT 1 FROM DOC_TEXT DT WHERE DT.DOCUMENT_ID = D.ID AND DT.CONTENT CONTAINING ?))`);
    const needle = String(query.q).toUpperCase();
    params.push(needle, needle);
  }

  return { sql: ' WHERE ' + clauses.join(' AND '), params };
}

async function attachTags(items) {
  if (items.length === 0) return items;
  const ids = items.map((item) => item.id);
  const placeholders = ids.map(() => '?').join(', ');
  const rows = await db.query(
    `SELECT DT.DOCUMENT_ID, T.ID, T.NAME
       FROM DOC_TAGS DT JOIN TAGS T ON T.ID = DT.TAG_ID
      WHERE DT.DOCUMENT_ID IN (${placeholders})
      ORDER BY T.NAME`,
    ids
  );
  const byDocument = new Map();
  for (const row of rows) {
    const key = Number(row.document_id);
    if (!byDocument.has(key)) byDocument.set(key, []);
    byDocument.get(key).push({ id: Number(row.id), name: row.name });
  }
  for (const item of items) item.tags = byDocument.get(item.id) || [];
  return items;
}

async function listDocuments(query, isAdmin) {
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

  // Поиск: сначала точное совпадение номера, потом вхождение номера, затем
  // название, и только потом документы, где запрос встречается в тексте.
  const needle = query.q ? String(query.q).trim().toUpperCase() : '';
  const byRelevance = Boolean(needle) && (!query.sort || query.sort === 'relevance');
  const orderSql = byRelevance
    ? `CASE
         WHEN UPPER(D.REG_NUMBER) = ? THEN 0
         WHEN UPPER(D.REG_NUMBER) CONTAINING ? THEN 1
         WHEN UPPER(D.TITLE) CONTAINING ? THEN 2
         ELSE 3 END, D.REG_NUMBER, D.ID`
    : `${nullsLast}${sortColumn} ${direction}, D.ID`;
  const orderParams = byRelevance ? [needle, needle, needle] : [];

  const rows = await db.query(
    `${SELECT_BASE}${where.sql} ORDER BY ${orderSql} ROWS ? TO ?`,
    [...where.params, ...orderParams, offset + 1, offset + limit]
  );

  const items = rows.map(toListItem);
  await attachTags(items);

  // Откуда совпадение: номер, название или только текст документа.
  if (needle) {
    for (const item of items) {
      const reg = String(item.regNumber || '').toUpperCase();
      const title = String(item.title || '').toUpperCase();
      item.matchType = reg.includes(needle) ? 'number' : title.includes(needle) ? 'title' : 'text';
    }
  }

  return { items, total, page, limit };
}

async function getDocument(id) {
  const row = await db.queryOne(`${SELECT_BASE} WHERE D.ID = ?`, [id]);
  if (!row) return null;
  const item = toListItem(row);
  await attachTags([item]);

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
    keywords: row.keywords,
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

/** Документы, у которых срок истекает в ближайшие дни или уже истёк. */
async function validityQueue(windowDays = EXPIRING_SOON_DAYS) {
  const rows = await db.query(
    `${SELECT_BASE}
      WHERE D.IS_DELETED = 0
        AND D.IS_CANCELLED = 0
        AND D.VALID_UNTIL IS NOT NULL
        AND (S.IS_HIDDEN = 0 OR S.IS_HIDDEN IS NULL)
        AND (S.IS_ARCHIVED = 0 OR S.IS_ARCHIVED IS NULL)
      ORDER BY D.VALID_UNTIL ASC`
  );

  const expired = [];
  const expiring = [];
  const upcoming = [];
  for (const row of rows) {
    const item = toListItem(row);
    if (item.validityState === 'expired') expired.push(item);
    else if (item.validityState === 'expiring') expiring.push(item);
    else if (item.validityDays !== null && item.validityDays <= windowDays) upcoming.push(item);
  }
  return {
    window: windowDays,
    counts: { expired: expired.length, expiring: expiring.length, upcoming: upcoming.length },
    expired,
    expiring,
    upcoming,
  };
}

/** Полнотекстовый поисковый текст: пересобирается при изменении карточки. */
async function rebuildSearchText(documentId) {
  const row = await db.queryOne(
    `SELECT D.ID, D.REG_NUMBER, D.TITLE, D.ANNOTATION, D.KEYWORDS,
            S.NAME AS SECTION_NAME
       FROM DOCUMENTS D
       LEFT JOIN SECTIONS S ON S.ID = D.SECTION_ID
      WHERE D.ID = ?`,
    [documentId]
  );
  if (!row) return;

  const tagRows = await db.query(
    'SELECT T.NAME FROM DOC_TAGS DT JOIN TAGS T ON T.ID = DT.TAG_ID WHERE DT.DOCUMENT_ID = ?',
    [documentId]
  );

  const text = buildSearchText({
    regNumber: row.reg_number || '',
    title: row.title,
    annotation: row.annotation,
    keywords: row.keywords,
    sectionName: row.section_name,
    tagNames: tagRows.map((tag) => tag.name),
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
  VALIDITY_LABELS,
  EXPIRING_DAYS,
  EXPIRING_SOON_DAYS,
  SORT_FIELDS,
  SELECT_BASE,
  listDocuments,
  getDocument,
  validityQueue,
  toListItem,
  validityOf,
  rebuildSearchText,
  saveDocumentText,
  documentTextPreview,
  toISODate,
  toTimestamp,
};
