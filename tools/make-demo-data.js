'use strict';

/**
 * Собирает демонстрационные данные картотеки из папки с документами.
 * Запуск: node tools/make-demo-data.js --dir "D:\DSH\СТП\СТП на рабочем месте"
 *
 * Результат — tools/demo-data.json для демо-режима (node tools/demo-api.js).
 * Срок действия в демо не выдумывается: берётся «дата документа + 5 лет»,
 * чтобы интерфейс контроля сроков было на чём показать.
 */

const fs = require('fs');
const path = require('path');
const { parseDocumentName, syntheticRegNumber } = require('../server/scripts/lib/filename-parser');

const EXTENSIONS = new Set(['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.odt', '.ods', '.rtf', '.txt']);

const SECTIONS = [
  {
    id: 1, code: '01', name: 'Оперативное управление',
    color: '#0f6cbd', icon: 'radio',
    pattern: /диспетчер|оперативно-выездн|несчастн|режимов работы/i,
  },
  {
    id: 2, code: '02', name: 'Релейная защита и автоматика',
    color: '#7719aa', icon: 'bolt',
    pattern: /^СТП 33\d+\.35\.|защит|автоматик/i,
  },
  {
    id: 3, code: '03', name: 'Охрана труда и безопасность',
    color: '#bc4b09', icon: 'shield',
    pattern: /охрана труда|индивидуальной защиты|безопасн|пожар/i,
  },
  {
    id: 4, code: '04', name: 'Эксплуатация оборудования и сетей',
    color: '#0e700e', icon: 'wrench',
    pattern: /./,
  },
];

const WORKPLACE = { id: 5, code: '05', name: 'Стандарты на рабочем месте', color: '#5c0e6c', icon: 'book-open' };

function sectionOf(title) {
  return SECTIONS.find((section) => section.pattern.test(title)) || SECTIONS[SECTIONS.length - 1];
}

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (EXTENSIONS.has(path.extname(entry.name).toLowerCase())) out.push(full);
  }
  return out;
}

function addYears(isoDate, years) {
  if (!isoDate) return null;
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCFullYear(date.getUTCFullYear() + years);
  return date.toISOString().slice(0, 10);
}

function main() {
  const index = process.argv.indexOf('--dir');
  const dir = index > -1 ? process.argv[index + 1] : null;
  if (!dir || !fs.existsSync(dir)) {
    console.error('Укажите папку: --dir "D:\\путь\\к\\документам"');
    process.exit(1);
  }

  const files = walk(dir).sort((a, b) => a.localeCompare(b, 'ru'));
  const usedSections = new Map();
  let unnumbered = 0;

  const documents = files.map((filePath, i) => {
    const parsed = parseDocumentName(path.basename(filePath, path.extname(filePath)));
    let regNumber = parsed.regNumber;
    if (!regNumber) {
      unnumbered += 1;
      regNumber = syntheticRegNumber(unnumbered);
    }

    const section = sectionOf(parsed.title);
    if (!usedSections.has(section.id)) usedSections.set(section.id, section);

    const docDate = parsed.year ? `${parsed.year}-01-01` : null;
    return {
      id: i + 1,
      regNumber,
      title: parsed.title,
      annotation: null,
      sectionId: section.id,
      docDate,
      effectiveDate: docDate,
      validUntil: addYears(docDate, 5),
      isCancelled: false,
      tags: parsed.tags,
      sizeBytes: fs.statSync(filePath).size,
      fileName: path.basename(filePath),
      isAmendment: parsed.isAmendment,
    };
  });

  const sections = [...usedSections.values()].map((section) => ({
    id: section.id,
    parentId: null,
    name: section.name,
    path: String(section.id),
    levelNo: 1,
    sortOrder: section.id * 10,
    isHidden: false,
    isArchived: false,
    color: section.color,
    icon: section.icon,
    description: null,
    children: [],
  }));

  const payload = {
    source: dir,
    generatedAt: new Date().toISOString(),
    sections,
    documents,
  };

  const target = path.join(__dirname, 'demo-data.json');
  fs.writeFileSync(target, JSON.stringify(payload, null, 2), 'utf8');
  console.log(`документов: ${documents.length}, разделов: ${sections.length}`);
  console.log(`записано: ${target}`);
}

main();
