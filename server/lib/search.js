'use strict';

/**
 * Поиск по картотеке: нормализация, разбор запроса и денормализованное поле.
 *
 * Правила:
 *   - регистр не важен, «ё» и «е» считаются одной буквой;
 *   - несколько слов — все должны встретиться (каждое где-то в документе);
 *   - "в кавычках" — точная фраза, порядок слов важен;
 *   - -слово — исключить документы, где оно есть.
 */

/** Верхний регистр, ё→е, единые пробелы — так же хранится SEARCH_TEXT. */
function normalize(value) {
  return String(value == null ? '' : value)
    .replace(/\u00a0/g, ' ')
    .toUpperCase()
    .replace(/Ё/g, 'Е')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Денормализованное поле карточки: номер, название, аннотация, ключевые слова,
 * раздел. Всё в верхнем регистре и с «е» вместо «ё», чтобы запрос совпадал.
 */
function buildSearchText(parts) {
  const chunks = [
    parts.regNumber,
    parts.title,
    parts.annotation,
    parts.keywords,
    parts.sectionName,
    parts.sectionPath,
  ];
  return normalize(chunks.filter(Boolean).join(' | ')).slice(0, 8000);
}

/**
 * Разбирает строку запроса на слова, фразы и исключения.
 * Возвращает { terms, phrases, excluded } — все значения уже нормализованы.
 */
function parseQuery(raw) {
  const text = String(raw == null ? '' : raw).replace(/\u00a0/g, ' ');
  const terms = [];
  const phrases = [];
  const excluded = [];

  // -"точная фраза" | "фраза" | -слово | слово
  const pattern = /(-?)"([^"]*)"|(-?)([^\s"]+)/g;
  let match;
  while ((match = pattern.exec(text)) !== null) {
    const negative = Boolean(match[1] || match[3]);
    const value = normalize(match[2] || match[4] || '');
    if (!value) continue;
    if (negative) {
      excluded.push(value);
    } else if (match[2] !== undefined) {
      phrases.push(value);
    } else {
      terms.push(value);
    }
  }

  const singleWordPhrases = phrases.filter((phrase) => !phrase.includes(' '));
  const realPhrases = phrases.filter((phrase) => phrase.includes(' '));
  for (const word of singleWordPhrases) {
    if (!terms.includes(word)) terms.push(word);
  }

  return { terms, phrases: realPhrases, excluded };
}

/**
 * Варианты написания для сравнения с «сырым» текстом из DOC_TEXT: в базе
 * встречаются и «учет», и «учёт», а переносы слов теряют дефисы — поэтому
 * проверяем оба написания и склеенный вариант.
 */
function spellingVariants(value) {
  const variants = [value];
  if (value.includes('Е')) variants.push(value.replace(/Е/g, 'Ё'));
  if (value.includes('-')) {
    variants.push(value.replace(/-/g, ''));
    if (value.includes('Е')) variants.push(value.replace(/-/g, '').replace(/Е/g, 'Ё'));
  }
  return [...new Set(variants)];
}

/** Набор проверок для одного слова/фразы: { sql, params }. */
function matchClause(value, scope) {
  if (scope === 'meta') {
    return { sql: 'D.SEARCH_TEXT CONTAINING ?', params: [value] };
  }
  const variants = spellingVariants(value);
  const inMeta = variants.map(() => 'D.SEARCH_TEXT CONTAINING ?').join(' OR ');
  const inText = variants.map(() => 'DT.CONTENT CONTAINING ?').join(' OR ');
  return {
    sql: `((${inMeta}) OR EXISTS (
        SELECT 1 FROM DOC_TEXT DT
         WHERE DT.DOCUMENT_ID = D.ID AND (${inText})))`,
    params: [...variants, ...variants],
  };
}

module.exports = {
  normalize,
  buildSearchText,
  parseQuery,
  spellingVariants,
  matchClause,
};
