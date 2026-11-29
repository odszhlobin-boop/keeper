'use strict';

const ExcelJS = require('exceljs');
const { VALIDITY_LABELS } = require('./documents');

const HEADER_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E2E2' } };
const TITLE_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1B1B1B' } };
const BORDER = {
  top: { style: 'thin', color: { argb: 'FFD4D4D4' } },
  left: { style: 'thin', color: { argb: 'FFD4D4D4' } },
  bottom: { style: 'thin', color: { argb: 'FFD4D4D4' } },
  right: { style: 'thin', color: { argb: 'FFD4D4D4' } },
};

const COLUMNS = [
  { key: 'index', header: '№', width: 6 },
  { key: 'regNumber', header: 'Рег. номер', width: 18 },
  { key: 'title', header: 'Наименование', width: 54 },
  { key: 'section', header: 'Раздел', width: 30 },
  { key: 'docDate', header: 'Дата документа', width: 14 },
  { key: 'effectiveDate', header: 'Введён в действие', width: 16 },
  { key: 'validUntil', header: 'Действует до', width: 16 },
  { key: 'validity', header: 'Состояние', width: 16 },
  { key: 'daysLeft', header: 'Осталось дней', width: 14 },
  { key: 'tags', header: 'Теги', width: 30 },
  { key: 'files', header: 'Файлов', width: 9 },
];

function validityLabel(item) {
  const base = VALIDITY_LABELS[item.validityState] || item.validityState;
  if (item.validityState === 'expired') return `${base} (${Math.abs(item.validityDays)} дн.)`;
  if (item.validityState === 'expiring') return `${base} (${item.validityDays} дн.)`;
  return base;
}

function describeFilters(filters) {
  const parts = [];
  if (filters.q) parts.push(`поиск: ${filters.q}`);
  if (filters.validity) parts.push(`состояние: ${VALIDITY_LABELS[filters.validity] || filters.validity}`);
  if (filters.sectionId) parts.push(`раздел: ${filters.sectionId}`);
  if (filters.archive) parts.push('архив');
  return parts.length > 0 ? parts.join('; ') : 'без отбора';
}

async function buildRegistryWorkbook(items, filters, meta) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'KEEPER';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('Документы', {
    views: [{ state: 'frozen', ySplit: 4 }],
    pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1 },
  });
  sheet.columns = COLUMNS.map((column) => ({ key: column.key, width: column.width }));

  const titleRow = sheet.addRow(['Картотека технической документации со сроками действия']);
  titleRow.font = { bold: true, size: 14, color: { argb: 'FFFFFFFF' } };
  sheet.mergeCells('A1:K1');
  titleRow.getCell(1).fill = TITLE_FILL;
  titleRow.alignment = { vertical: 'middle' };
  titleRow.height = 24;

  const metaRow = sheet.addRow([
    `${meta.orgName} · ${meta.generatedAt} · ${meta.user} · ${describeFilters(filters)}`,
  ]);
  sheet.mergeCells('A2:K2');
  metaRow.font = { size: 9, italic: true, color: { argb: 'FF474747' } };

  const headerRow = sheet.addRow(COLUMNS.map((column) => column.header));
  headerRow.eachCell((cell) => {
    cell.font = { bold: true, size: 9 };
    cell.fill = HEADER_FILL;
    cell.border = BORDER;
    cell.alignment = { vertical: 'middle', wrapText: true };
  });
  headerRow.height = 30;

  items.forEach((item, index) => {
    const row = sheet.addRow([
      index + 1,
      item.regNumber,
      item.title,
      item.section ? item.section.name : '',
      item.docDate || '',
      item.effectiveDate || '',
      item.validUntil || 'бессрочно',
      validityLabel(item),
      item.validityDays === null ? '' : item.validityDays,
      item.tags.map((tag) => tag.name).join(', '),
      item.filesCount,
    ]);
    row.eachCell((cell) => {
      cell.border = BORDER;
      cell.font = { size: 9 };
      cell.alignment = { vertical: 'top', wrapText: true };
    });
    const stateCell = row.getCell(10);
    if (item.validityState === 'expired') stateCell.font = { size: 9, bold: true, color: { argb: 'FFC0262C' } };
    else if (item.validityState === 'expiring') stateCell.font = { size: 9, bold: true, color: { argb: 'FF836700' } };
    if (index % 2 === 1) {
      row.eachCell((cell) => {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF7F7F7' } };
      });
    }
  });

  const totalRow = sheet.addRow([`Всего: ${items.length}`]);
  sheet.mergeCells(`A${totalRow.number}:N${totalRow.number}`);
  totalRow.font = { bold: true, size: 9 };

  // --- Сводка по срокам
  const stats = workbook.addWorksheet('Сроки действия');
  stats.columns = [{ width: 34 }, { width: 14 }, { width: 14 }];
  const statsTitle = stats.addRow(['Состояние', 'Документов', 'Доля']);
  statsTitle.eachCell((cell) => {
    cell.font = { bold: true, size: 9 };
    cell.fill = HEADER_FILL;
    cell.border = BORDER;
  });

  const byState = new Map();
  const bySection = new Map();
  for (const item of items) {
    byState.set(item.validityState, (byState.get(item.validityState) || 0) + 1);
    const sectionName = item.section ? item.section.name : 'Без раздела';
    bySection.set(sectionName, (bySection.get(sectionName) || 0) + 1);
  }

  const pushRow = (label, value, share) => {
    const row = stats.addRow([label, value, share]);
    row.eachCell((cell) => { cell.border = BORDER; cell.font = { size: 9 }; });
  };
  pushRow('ВСЕГО', items.length, '100%');
  for (const [state, count] of byState.entries()) {
    pushRow(VALIDITY_LABELS[state] || state, count, `${Math.round((count / items.length) * 100)}%`);
  }
  stats.addRow([]);
  const sectionTitle = stats.addRow(['По разделам', 'Документов', '']);
  sectionTitle.eachCell((cell) => { cell.font = { bold: true, size: 9 }; cell.fill = HEADER_FILL; });
  for (const [section, count] of bySection.entries()) pushRow(section, count, '');

  // --- Параметры
  const params = workbook.addWorksheet('Параметры');
  params.columns = [{ width: 28 }, { width: 80 }];
  const paramTitle = params.addRow(['Параметр', 'Значение']);
  paramTitle.eachCell((cell) => {
    cell.font = { bold: true, size: 9 };
    cell.fill = HEADER_FILL;
    cell.border = BORDER;
  });
  const pushParam = (label, value) => {
    const row = params.addRow([label, value]);
    row.eachCell((cell) => { cell.border = BORDER; cell.font = { size: 9 }; });
  };
  pushParam('Организация', meta.orgName);
  pushParam('Дата формирования', meta.generatedAt);
  pushParam('Кем сформировано', meta.user);
  pushParam('Фильтры', describeFilters(filters));
  pushParam('Строк в выгрузке', items.length);
  pushParam('Версия системы', meta.version);

  return workbook;
}

module.exports = { buildRegistryWorkbook };
