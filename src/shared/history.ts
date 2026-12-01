import type { AuditDto } from './api';
import { formatBytes, formatDate, plural } from './lib';

/**
 * История документа человеческим языком.
 * В базе лежит машинный код действия и JSON с фактами; показывать их сырыми
 * незачем — здесь они превращаются в короткую фразу и пару уточнений.
 */
export interface HistoryText {
  title: string;
  details: string[];
}

type Payload = Record<string, unknown>;

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function list(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function pagesLabel(count: number): string {
  return `${count} ${plural(count, ['страница', 'страницы', 'страниц'])}`;
}

function validityLabel(value: string | null): string {
  if (!value) return 'бессрочно';
  const formatted = formatDate(value);
  return formatted || value;
}

/** Что произошло и что стоит уточнить — без кодов и JSON. */
export function describeAudit(entry: AuditDto): HistoryText {
  const payload = (entry.payload && typeof entry.payload === 'object' ? entry.payload : {}) as Payload;
  const regNumber = text(payload.regNumber);
  const file = text(payload.file) || text(payload.name);
  const details: string[] = [];

  switch (entry.action) {
    case 'IMPORT_DOCUMENT': {
      const pages = num(payload.pages);
      const tags = list(payload.tags);
      const facts: string[] = [];
      if (regNumber) facts.push(regNumber);
      if (pages) facts.push(pagesLabel(pages));
      if (tags.length) facts.push(`теги: ${tags.join(', ')}`);
      if (facts.length) details.push(facts.join(' · '));
      if (file) details.push(`Файл: ${file}`);
      return { title: 'Документ добавлен импортом из папки', details };
    }

    case 'CREATE_DOCUMENT': {
      const validUntil = text(payload.validUntil);
      if (regNumber) details.push(regNumber);
      details.push(`срок: ${validityLabel(validUntil)}`);
      return { title: 'Карточка создана', details };
    }

    case 'UPDATE_DOCUMENT': {
      const fields = num(payload.fields);
      if (fields) details.push(`изменено ${fields} ${plural(fields, ['поле', 'поля', 'полей'])}`);
      return { title: 'Карточка изменена', details };
    }

    case 'SET_VALIDITY': {
      const from = text(payload.from);
      const to = text(payload.to);
      const note = text(payload.note);
      details.push(`было: ${validityLabel(from)} → стало: ${validityLabel(to)}`);
      if (note) details.push(`основание: ${note}`);
      if (file) details.push(`файл: ${file}`);
      return { title: 'Изменён срок действия', details };
    }

    case 'CANCEL_DOCUMENT': {
      const reason = text(payload.reason);
      if (reason) details.push(`причина: ${reason}`);
      return { title: 'Действие документа снято', details };
    }

    case 'REINSTATE_DOCUMENT':
      return { title: 'Документ возвращён в действие', details };

    case 'TRASH_DOCUMENT':
      return { title: 'Карточка перемещена в корзину', details };

    case 'RESTORE_DOCUMENT':
      return { title: 'Карточка восстановлена из корзины', details };

    case 'PURGE_DOCUMENT': {
      const files = num(payload.files);
      if (regNumber) details.push(regNumber);
      if (files) details.push(`удалено ${files} ${plural(files, ['файл', 'файла', 'файлов'])}`);
      return { title: 'Карточка удалена безвозвратно', details };
    }

    case 'EXTRACT_TEXT': {
      const chars = num(payload.chars);
      const pages = num(payload.pages);
      const empty = payload.empty === true;
      if (empty) return { title: 'Текст не найден — документ без текстового слоя', details: ['нужно распознавание (OCR)'] };
      const facts: string[] = [];
      if (chars) facts.push(`${chars.toLocaleString('ru-RU')} ${plural(chars, ['символ', 'символа', 'символов'])}`);
      if (pages) facts.push(pagesLabel(pages));
      if (facts.length) details.push(facts.join(' · '));
      return { title: 'Извлечён текстовый слой', details };
    }

    case 'UPLOAD_FILE': {
      const size = num(payload.size);
      if (file) details.push(file);
      if (size) details.push(formatBytes(size));
      return { title: 'Добавлен файл', details };
    }

    case 'DELETE_FILE':
      if (file) details.push(file);
      return { title: 'Файл удалён', details };

    case 'CREATE_SECTION': {
      const name = text(payload.name);
      if (name) details.push(`«${name}»`);
      return { title: 'Раздел создан', details };
    }

    case 'UPDATE_SECTION': {
      const name = text(payload.name);
      if (name) details.push(`«${name}»`);
      return { title: 'Раздел изменён', details };
    }

    case 'DELETE_SECTION': {
      const name = text(payload.name);
      if (name) details.push(`«${name}»`);
      return { title: 'Раздел удалён', details };
    }

    case 'ADMIN_ELEVATE':
      return { title: 'Включён режим администратора', details };

    case 'ADMIN_DROP':
      return { title: 'Режим администратора выключен', details };

    case 'ADMIN_ELEVATE_FAILED':
      return { title: 'Неудачная попытка входа в админ-режим', details };

    case 'CHANGE_ADMIN_PASSWORD':
      return { title: 'Пароль админ-режима изменён', details };

    case 'CHANGE_ADMIN_PASSWORD_FAILED':
      return { title: 'Неудачная попытка смены пароля админ-режима', details };

    default:
      return { title: entry.action, details };
  }
}
