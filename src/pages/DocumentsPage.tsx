import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useAdmin } from '../app/admin';
import {
  useGetBundleQuery, useGetDocumentsQuery, useGetSummaryQuery, useLazyGetDocumentFilesQuery,
  type DocumentFileDto, type DocumentListItem, type SectionNode,
} from '../shared/api';
import { Button, Chip, EmptyState, Modal, SkeletonRows } from '../shared/ui';
import { formatBytes, toast } from '../shared/lib';
import { SectionTree } from '../widgets/SectionTree';
import { DocumentsTable } from '../widgets/DocumentsTable';
import { FileViewer, type ViewerFile } from '../widgets/FileViewer';
import { DocumentForm } from './DocumentForm';

const PAGE_SIZE = 50;

function flatten(nodes: SectionNode[], out: SectionNode[] = []): SectionNode[] {
  for (const node of nodes) {
    out.push(node);
    flatten(node.children || [], out);
  }
  return out;
}

const VALIDITY_FILTERS = [
  { value: '', label: 'Все' },
  { value: 'active', label: 'Действующие' },
  { value: 'expiring', label: 'Истекают' },
  { value: 'expired', label: 'Просрочены' },
  { value: 'perpetual', label: 'Бессрочные' },
  { value: 'cancelled', label: 'Снятые' },
];

export function DocumentsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { active } = useAdmin();
  const [createOpen, setCreateOpen] = useState(false);
  const [viewer, setViewer] = useState<ViewerFile | null>(null);
  const [picker, setPicker] = useState<{ title: string; files: DocumentFileDto[] } | null>(null);
  const [loadFiles] = useLazyGetDocumentFilesQuery();

  const q = searchParams.get('q') || '';
  const sectionId = Number(searchParams.get('sectionId')) || null;
  const validity = searchParams.get('validity') || '';
  // meta — только реквизиты карточки (быстро), full — ещё и текст файлов
  const scope = searchParams.get('scope') === 'meta' ? 'meta' : 'full';
  // при поиске по умолчанию сначала точные совпадения, а не алфавит
  const sort = searchParams.get('sort') || (q ? 'relevance' : 'regNumber');
  const order = (searchParams.get('order') as 'asc' | 'desc') || 'asc';

  const { data: bundle } = useGetBundleQuery();
  const { data: summary } = useGetSummaryQuery();
  const flatSections = flatten(bundle?.sections || []);

  // Лента без страниц: копим загруженное и подгружаем следующую порцию у края.
  const filterKey = JSON.stringify([q, sectionId, validity, scope, sort, order]);
  const [pageNo, setPageNo] = useState(1);
  const [items, setItems] = useState<DocumentListItem[]>([]);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  const { data, isFetching, isError } = useGetDocumentsQuery({
    q: q || undefined,
    sectionId: sectionId || undefined,
    validity: validity || undefined,
    scope: scope === 'meta' ? 'meta' : undefined,
    _page: pageNo,
    _limit: PAGE_SIZE,
    sort,
    order,
  });

  // новый отбор или сортировка — начинаем ленту заново
  useEffect(() => {
    setPageNo(1);
    setItems([]);
  }, [filterKey]);

  useEffect(() => {
    if (!data) return;
    setItems((prev) => {
      if (pageNo === 1) return data.items;
      const seen = new Set(prev.map((item) => item.id));
      return [...prev, ...data.items.filter((item) => !seen.has(item.id))];
    });
  }, [data, pageNo]);

  const total = data?.total ?? 0;
  const hasMore = items.length < total;

  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || !hasMore || isFetching) return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setPageNo((current) => current + 1);
      },
      { rootMargin: '600px 0px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, isFetching, items.length]);

  const update = (patch: Record<string, string | undefined>) => {
    const next = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined || value === '') next.delete(key);
      else next.set(key, value);
    }
    setSearchParams(next);
  };

  // Запрос передаётся в просмотрщик только при первом открытии документа из
  // результатов поиска: повторное открытие начинается с чистого поля поиска.
  const openedForQuery = useRef<Set<number>>(new Set());
  useEffect(() => {
    openedForQuery.current = new Set();
  }, [q]);

  const openFile = (file: ViewerFile) => {
    const applyQuery = Boolean(q) && !openedForQuery.current.has(file.id);
    if (applyQuery) openedForQuery.current.add(file.id);
    setViewer({ ...file, query: applyQuery ? q : undefined });
  };

  /** «Просмотр»: один файл открываем сразу, несколько — сначала выбор. */
  const openDocument = async (item: DocumentListItem) => {
    // файла нет — показываем карточку: там реквизиты и загрузка
    if (!item.mainFileId) return openCard(item);
    if (item.filesCount <= 1) {
      openFile({
        id: item.mainFileId,
        name: item.mainFileName || 'документ.pdf',
        mime: item.mainFileMime,
      });
      return;
    }
    try {
      const files = await loadFiles(item.id, true).unwrap();
      setPicker({ title: item.title, files });
    } catch {
      toast('Не удалось получить список файлов', 'error');
    }
  };

  /** Переход на страницу карточки документа. */
  const openCard = (item: DocumentListItem) => {
    navigate(`/documents/${item.id}`);
  };

  // запоминаем, откуда ушли в карточку: кнопка «← Картотека» вернёт сюда,
  // с тем же разделом и отбором, а не в корень
  useEffect(() => {
    try {
      window.sessionStorage.setItem('keeper:registry', `${location.pathname}${location.search}`);
    } catch {
      /* приватный режим — просто вернёмся в корень */
    }
  }, [location.pathname, location.search]);

  return (
    <>
      <SectionTree
        nodes={bundle?.sections || []}
        selectedId={sectionId}
        isAdmin={active}
        onSelect={(node) => update({ sectionId: node ? String(node.id) : undefined })}
      />

      <section className="content">
        <div className="page-head">
          <div>
            <h1 className="page-title">
              {sectionId
                ? flatSections.find((node) => node.id === sectionId)?.name || 'Раздел'
                : 'Оперативная документация'}
            </h1>
            <p className="page-sub">
              {total > 0 ? `${total} документов по текущему отбору` : 'Отбор пуст'}
              {summary
                ? ` · требуют внимания ${summary.validity.expired + summary.validity.expiring}: просрочено ${summary.validity.expired}, истекает ${summary.validity.expiring}`
                : ''}
            </p>
          </div>
          <div className="page-head__actions">
            {active ? (
              <Button variant="primary" onClick={() => setCreateOpen(true)}>+ документ</Button>
            ) : null}
          </div>
        </div>

        <div className="toolbar">
          <div className="tag-list">
            {VALIDITY_FILTERS.map((filter) => (
              <Chip
                key={filter.value || 'all'}
                active={validity === filter.value}
                onClick={() => update({ validity: filter.value || undefined })}
              >
                {filter.label}
              </Chip>
            ))}
          </div>
          {q ? (
            <div className="tag-list toolbar__scope" title="Где искать: только номер, название и ключевые слова — или ещё и текст файлов">
              <Chip active={scope === 'full'} onClick={() => update({ scope: undefined })}>
                С текстом
              </Chip>
              <Chip active={scope === 'meta'} onClick={() => update({ scope: 'meta' })}>
                Только реквизиты
              </Chip>
            </div>
          ) : null}
          <div className="toolbar__spacer" />
          {q ? (
            <span className="muted toolbar__query">Поиск: «{q}»</span>
          ) : null}
          {(q || validity || sectionId) ? (
            <Button variant="secondary" className="filter-reset" onClick={() => setSearchParams(new URLSearchParams())}>
              Сбросить фильтр
            </Button>
          ) : null}
        </div>

        {q && sort === 'relevance' ? (
          <p className="match-note-line">
            Сначала документы, где запрос совпадает с номером или названием, ниже — где он
            встречается в тексте. Чтобы вернуться к алфавиту, нажмите «Рег. номер».
          </p>
        ) : null}

        <div className="table-wrap">
          {isFetching && items.length === 0 ? (
            <SkeletonRows rows={8} />
          ) : isError ? (
            <EmptyState title="Не удалось загрузить картотеку" description="Проверьте соединение с сервером." />
          ) : items.length === 0 ? (
            <EmptyState
              title="По этому отбору документов нет"
              description={active ? 'Создайте карточку кнопкой «+ документ».' : 'Документы добавляет администратор.'}
              action={active ? <Button variant="primary" onClick={() => setCreateOpen(true)}>Создать документ</Button> : undefined}
            />
          ) : (
            <DocumentsTable
              items={items}
              sort={sort}
              order={order}
              onOpen={openDocument}
              onCard={openCard}
              onSort={(field) => update({
                sort: field,
                order: sort === field && order === 'asc' ? 'desc' : 'asc',
              })}
            />
          )}
        </div>

        {items.length > 0 ? (
          <div className="list-footer">
            <span className="muted">
              Показано {items.length} из {total}
            </span>
            {hasMore ? (
              <span className="muted">{isFetching ? 'Загружаю ещё…' : 'Прокрутите вниз — подгрузятся следующие'}</span>
            ) : null}
          </div>
        ) : null}
        <div ref={sentinelRef} className="list-sentinel" aria-hidden="true" />
      </section>

      <DocumentForm open={createOpen} onClose={() => setCreateOpen(false)} />
      <FileViewer file={viewer} onClose={() => setViewer(null)} />

      <Modal
        open={Boolean(picker)}
        title="Выберите файл для просмотра"
        onClose={() => setPicker(null)}
        footer={<Button onClick={() => setPicker(null)}>Отмена</Button>}
      >
        <p className="modal__text" style={{ marginTop: 0 }}>{picker ? picker.title : ''}</p>
        <div className="file-picker">
          {(picker?.files || []).map((file) => (
            <div
              key={file.id}
              className="file-picker__row file-picker__row--clickable"
              role="button"
              tabIndex={0}
              title="Открыть в просмотрщике"
              onClick={() => {
                openFile({ id: file.id, name: file.originalName, mime: file.mime });
                setPicker(null);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  openFile({ id: file.id, name: file.originalName, mime: file.mime });
                  setPicker(null);
                }
              }}
            >
              <div className="file-picker__name">
                <b>{file.originalName}</b>
                <div className="muted">{formatBytes(file.sizeBytes)}</div>
              </div>
            </div>
          ))}
        </div>
      </Modal>
    </>
  );
}
