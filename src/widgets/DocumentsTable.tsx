import { useNavigate } from 'react-router-dom';
import { type DocumentListItem } from '../shared/api';
import { ValidityDays, ValidityStamp } from '../shared/ui';
import { formatDate, toast } from '../shared/lib';
import type { ViewerFile } from './FileViewer';

interface DocumentsTableProps {
  items: DocumentListItem[];
  sort?: string;
  order?: 'asc' | 'desc';
  onSort: (field: string) => void;
  onOpenFile: (file: ViewerFile) => void;
}

const COLUMNS: Array<{ key: string; label: string; sortable?: boolean }> = [
  { key: 'regNumber', label: 'Рег. номер', sortable: true },
  { key: 'title', label: 'Наименование', sortable: true },
  { key: 'section', label: 'Раздел' },
  { key: 'validUntil', label: 'Действует до', sortable: true },
  { key: 'state', label: 'Состояние' },
  { key: 'files', label: 'Файлы' },
];

export function DocumentsTable({ items, sort, order, onSort, onOpenFile }: DocumentsTableProps) {
  const navigate = useNavigate();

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
            onClick={() => navigate(`/documents/${item.id}`)}
            tabIndex={0}
            onKeyDown={(event) => {
              if (event.key === 'Enter') navigate(`/documents/${item.id}`);
            }}
          >
            <td className="cell-reg">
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
            </td>

            <td className="cell-title">
              <b>{item.title}</b>
              <div className="tag-list" style={{ marginTop: 3 }}>
                {item.tags.slice(0, 2).map((tag) => (
                  <span key={tag.id} className="chip chip--static">{tag.name}</span>
                ))}
                {item.tags.length > 2 ? <span className="chip chip--static">+{item.tags.length - 2}</span> : null}
              </div>
            </td>

            <td className="muted" style={{ fontSize: 12.5 }}>
              {item.section ? item.section.name : '—'}
            </td>

            <td>
              <div className="mono" style={{ fontSize: 13 }}>
                {item.validUntil ? formatDate(item.validUntil) : 'бессрочно'}
              </div>
              <ValidityDays state={item.validityState} days={item.validityDays} />
            </td>

            <td>
              <ValidityStamp state={item.validityState} label={item.validityLabel} />
            </td>

            <td>
              {item.mainFileId ? (
                <button
                  type="button"
                  className="btn btn--s btn--subtle"
                  title="Открыть документ"
                  onClick={(event) => {
                    event.stopPropagation();
                    onOpenFile({
                      id: item.mainFileId as number,
                      name: item.mainFileName || `${item.regNumber}.pdf`,
                      mime: item.mainFileMime,
                    });
                  }}
                >
                  Открыть
                </button>
              ) : (
                <span className="muted" style={{ fontSize: 12 }}>нет файла</span>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
