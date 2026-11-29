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
 * Возвращает { text, pages, chars, empty }.
 * Пустой результат — документ без текстового слоя (скан).
 */
async function extractPdfText(absolutePath) {
  const result = { text: '', pages: 0, chars: 0, empty: true };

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
    const parsed = await extractText(buffer, { mergePages: true });
    const text = normalizeText(parsed.text);
    return {
      text,
      pages: Number(parsed.totalPages) || 0,
      chars: text.length,
      empty: text.length === 0,
    };
  } catch (error) {
    result.error = error.message;
    return result;
  }
}

module.exports = { extractPdfText, normalizeText };
