import { useNavigate } from 'react-router-dom';
import { type DocumentListItem } from '../shared/api';
import { ValidityStamp } from '../shared/ui';
import { ArrowButton } from '../shared/ArrowButton';
import { toast } from '../shared/lib';
import type { ViewerFile } from './FileViewer';

interface DocumentsTableProps {
  items: DocumentListItem[];
  sort?: string;
  order?: 'asc' | 'desc';
  onSort: (field: string) => void;
  onOpenFile: (file: ViewerFile) => void;
  /** текущий поисковый запрос: с ним просмотрщик перейдёт к совпадению */
  query?: string;
}

const COLUMNS: Array<{ key: string; label: string; sortable?: boolean }> = [
  { key: 'regNumber', label: 'Рег. номер', sortable: true },
  { key: 'title', label: 'Наименование', sortable: true },
  { key: 'state', label: 'Состояние' },
  { key: 'files', label: 'Файлы' },
];

export function DocumentsTable({ items, sort, order, onSort, onOpenFile, query }: DocumentsTableProps) {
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
              {item.mainFileId ? (
                <ArrowButton
                  size="s"
                  text="Открыть"
                  title="Открыть документ"
                  onClick={(event) => {
                    event.stopPropagation();
                    onOpenFile({
                      id: item.mainFileId as number,
                      name: item.mainFileName || `${item.regNumber}.pdf`,
                      mime: item.mainFileMime,
                      query: query?.trim() || undefined,
                    });
                  }}
                />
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
