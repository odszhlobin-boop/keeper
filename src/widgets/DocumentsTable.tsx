import { type DocumentListItem } from '../shared/api';
import { ValidityStamp } from '../shared/ui';
import { ArrowButton } from '../shared/ArrowButton';
import { toast } from '../shared/lib';

interface DocumentsTableProps {
  items: DocumentListItem[];
  sort?: string;
  order?: 'asc' | 'desc';
  onSort: (field: string) => void;
  /** один файл — открываем сразу, несколько — сначала выбор */
  onOpen: (item: DocumentListItem) => void;
  /** переход на страницу карточки документа */
  onCard: (item: DocumentListItem) => void;
}

const COLUMNS: Array<{ key: string; label: string; sortable?: boolean }> = [
  { key: 'regNumber', label: 'Рег. номер', sortable: true },
  { key: 'title', label: 'Наименование', sortable: true },
  { key: 'state', label: 'Состояние' },
  { key: 'card', label: 'Карточка' },
];

export function DocumentsTable({ items, sort, order, onSort, onOpen, onCard }: DocumentsTableProps) {
  return (
    <table className="data">
      <caption className="sr-only">Картотека документов со сроками действия</caption>
      <thead>
        <tr>
          {COLUMNS.map((column) => {
            const ariaSort = sort === column.key
              ? (order === 'asc' ? 'ascending' : 'descending')
              : 'none';
            return (
              <th key={column.key} scope="col" aria-sort={ariaSort as 'none' | 'ascending' | 'descending'}>
                {column.sortable ? (
                  <button type="button" onClick={() => onSort(column.key)}>{column.label}</button>
                ) : column.label}
              </th>
            );
          })}
        </tr>
      </thead>
      <tbody>
        {items.map((item) => (
          <tr
            key={item.id}
            className="row-link"
            title={item.mainFileId ? 'Открыть документ' : 'Карточка без файла'}
            onClick={() => onOpen(item)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') onOpen(item);
            }}
            tabIndex={0}
          >
            <td className="cell-reg">
              {item.regNumber ? (
                <span
                  role="button"
                  tabIndex={-1}
                  title="Скопировать номер"
                  onClick={(event) => {
                    event.stopPropagation();
                    void navigator.clipboard.writeText(item.regNumber);
                    toast(`Номер ${item.regNumber} скопирован`, 'success');
                  }}
                >
                  {item.regNumber}
                </span>
              ) : (
                <span className="muted">без номера</span>
              )}
              {item.matchType === 'text' ? (
                <span className="chip chip--static match-note" title="Номер и название не совпали — запрос найден в тексте документа">
                  по тексту
                </span>
              ) : null}
            </td>

            <td className="cell-title">
              <b>{item.title}</b>
            </td>

            <td>
              <ValidityStamp state={item.validityState} label={item.validityLabel} />
            </td>

            <td>
              <ArrowButton
                text="Карточка документа"
                title="Сведения о документе: сроки, история, файлы"
                onClick={(event) => {
                  event.stopPropagation();
                  onCard(item);
                }}
              />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
