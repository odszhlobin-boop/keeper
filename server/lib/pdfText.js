'use strict';

/**
 * Извлечение текстового слоя из PDF.
 * Работает только для цифровых PDF: сканы без текстового слоя дают 0 символов —
 * это не ошибка, а признак того, что документ требует OCR.
 */

const fs = require('fs');

let unpdfPromise = null;

function loadUnpdf() {
  if (!unpdfPromise) unpdfPromise = import('unpdf');
  return unpdfPromise;
}

/** Нормализация: снять лишние пробелы, привести к одной строке на абзац. */
function normalizeText(raw) {
  return String(raw || '')
    .replace(/\u00ad/g, '')
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Возвращает { text, pages, chars, empty, pageTexts }.
 * pageTexts — текст постранично (для поиска с переходом на страницу).
 * Пустой результат — документ без текстового слоя (скан).
 */
async function extractPdfText(absolutePath) {
  const result = { text: '', pages: 0, chars: 0, empty: true, pageTexts: [] };

  if (!absolutePath || !fs.existsSync(absolutePath)) {
    result.error = 'файл не найден';
    return result;
  }

  const stat = fs.statSync(absolutePath);
  if (stat.size === 0) {
    result.error = 'файл пустой';
    return result;
  }

  try {
    const { extractText } = await loadUnpdf();
    const buffer = new Uint8Array(fs.readFileSync(absolutePath));
    // mergePages: false — получаем массив строк по страницам
    const parsed = await extractText(buffer, { mergePages: false });
    const pageTexts = (Array.isArray(parsed.text) ? parsed.text : [parsed.text]).map(normalizeText);
    const text = pageTexts.filter(Boolean).join('\n\n');
    return {
      text,
      pages: Number(parsed.totalPages) || pageTexts.length,
      chars: text.length,
      empty: text.length === 0,
      pageTexts,
    };
  } catch (error) {
    result.error = error.message;
    return result;
  }
}

module.exports = { extractPdfText, normalizeText };
