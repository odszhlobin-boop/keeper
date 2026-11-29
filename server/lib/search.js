'use strict';

/** Денормализованное поисковое поле: всё в верхнем регистре. */
function normalize(value) {
  return String(value == null ? '' : value).toUpperCase().replace(/\s+/g, ' ').trim();
}

function buildSearchText(parts) {
  const chunks = [
    parts.regNumber,
    parts.title,
    parts.annotation,
    parts.keywords,
    parts.sectionName,
    parts.sectionPath,
    parts.docTypeName,
    parts.divisionName,
    ...(parts.tagNames || []),
    parts.responsibleName,
  ];
  return normalize(chunks.filter(Boolean).join(' | ')).slice(0, 8000);
}

module.exports = { normalize, buildSearchText };
