'use strict';

/**
 * Разбор имён файлов технической документации.
 * Чистые функции без БД — используются импортёром и тестами.
 *
 * Поддерживаются имена вида:
 *   СТП 33240.01.218-25 Диспетчерские наименования
 *   ТКП 339-2022 (33240) Электроустановки на напряжение до 750 кВ
 *   СТП 09110.20.817-13 Инструкция ... (Переиздание с уч. Изменений 1-3)
 *   Изменение N1 к СТП 33240.01.218-25 Диспетчерские наименования
 *   Инструкция о порядке предоставления информации о несчастных случаях
 */

/** Виды документов по префиксу номера. */
const TYPE_BY_PREFIX = {
  'СТП': { code: 'STD', name: 'Стандарт' },
  'ТКП': { code: 'TKP', name: 'Технический кодекс' },
  'СТБ': { code: 'STB', name: 'Стандарт' },
  'ГОСТ': { code: 'GOST', name: 'Стандарт' },
  'СН': { code: 'SN', name: 'Строительные нормы' },
  'ПУЭ': { code: 'PUE', name: 'Правила' },
};

const AMENDMENT_TYPE = { code: 'IZM', name: 'Изменение' };
const UNNUMBERED_TYPE = { code: 'INSTR', name: 'Инструкция' };

/** Тематические теги по ключевым словам в названии. */
const TAG_RULES = [
  { tag: 'РЗА', pattern: /релейн|РЗА|противоаварийн/i },
  { tag: 'охрана труда', pattern: /охрана труда|индивидуальной защиты|безопасност/i },
  { tag: 'пожарная безопасность', pattern: /пожар/i },
  { tag: 'диспетчер', pattern: /диспетчер|оперативно/i },
  { tag: 'эксплуатация', pattern: /эксплуатац|техническ(ое|ого) обслуживан/i },
  { tag: 'ВЛ и КЛ', pattern: /лини|электропередач/i },
  { tag: 'изоляция', pattern: /элегаз|изоляц|заземлен/i },
  { tag: 'масла', pattern: /масл/i },
  { tag: 'аккумуляторы', pattern: /аккумулятор/i },
];

const PREFIXED = /^(СТП|ТКП|СТБ|ГОСТ|СН|ПУЭ)\s+([0-9][0-9А-Яа-я.\-]*(?:\s*\(\s*[0-9]+\s*\))?)\s+(.+)$/i;
const AMENDMENT = /^Изменение\s*(?:N|№|No\.?)?\s*([0-9]+)\s+к\s+(.+)$/i;

function cleanTitle(value) {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .replace(/[.\s]+$/, '')
    .trim();
}

/** Год из номера документа: СТП ...-13 → 2013, ТКП 339-2022 → 2022. */
function yearFromNumber(regNumber) {
  const match = /-(\d{2,4})(?:\s|$|\))/.exec(regNumber || '');
  if (!match) return null;
  const raw = match[1];
  if (raw.length === 4) return Number(raw);
  const short = Number(raw);
  return short <= 49 ? 2000 + short : 1900 + short;
}

function docTypeOf(prefix) {
  return TYPE_BY_PREFIX[String(prefix || '').toUpperCase()] || null;
}

function tagsOf(title) {
  return TAG_RULES.filter((rule) => rule.pattern.test(title)).map((rule) => rule.tag);
}

/**
 * Разбирает имя файла без расширения.
 * Возвращает: { regNumber, title, docTypeCode, docTypeName, year, isAmendment, baseRegNumber, tags }
 */
function parseDocumentName(rawName) {
  const name = cleanTitle(rawName);

  // Изменение к документу
  const amendment = AMENDMENT.exec(name);
  if (amendment) {
    const amendmentNo = amendment[1];
    const base = parseDocumentName(amendment[2]);
    const baseReg = base.regNumber || cleanTitle(amendment[2]);
    return {
      regNumber: `Изменение №${amendmentNo} к ${baseReg}`,
      title: base.title || cleanTitle(amendment[2]),
      docTypeCode: AMENDMENT_TYPE.code,
      docTypeName: AMENDMENT_TYPE.name,
      year: base.year,
      isAmendment: true,
      baseRegNumber: baseReg,
      tags: base.tags,
    };
  }

  // Документ с номером
  const prefixed = PREFIXED.exec(name);
  if (prefixed) {
    const prefix = prefixed[1].toUpperCase();
    const number = prefixed[2].replace(/\s+/g, ' ').trim();
    const title = cleanTitle(prefixed[3]);
    const regNumber = `${prefix} ${number}`;
    const type = docTypeOf(prefix) || UNNUMBERED_TYPE;
    return {
      regNumber,
      title,
      docTypeCode: type.code,
      docTypeName: type.name,
      year: yearFromNumber(number),
      isAmendment: false,
      baseRegNumber: null,
      tags: tagsOf(title),
    };
  }

  // Документ без номера — номер присваивается при импорте
  return {
    regNumber: null,
    title: name,
    docTypeCode: UNNUMBERED_TYPE.code,
    docTypeName: UNNUMBERED_TYPE.name,
    year: null,
    isAmendment: false,
    baseRegNumber: null,
    tags: tagsOf(name),
  };
}

/** Номер для документов без номера: БН-01, БН-02 … */
function syntheticRegNumber(index) {
  return `БН-${String(index).padStart(2, '0')}`;
}

module.exports = {
  parseDocumentName,
  syntheticRegNumber,
  yearFromNumber,
  tagsOf,
  TYPE_BY_PREFIX,
  AMENDMENT_TYPE,
  UNNUMBERED_TYPE,
};
