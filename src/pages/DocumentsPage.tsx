import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAdmin } from '../app/admin';
import {
  apiBase, useGetBundleQuery, useGetDocumentsQuery, useGetSummaryQuery,
  type SectionNode,
} from '../shared/api';
import { Button, Chip, EmptyState, Input, Pagination, SkeletonRows } from '../shared/ui';
import { toast } from '../shared/lib';
import { SectionTree } from '../widgets/SectionTree';
import { DocumentsTable } from '../widgets/DocumentsTable';
import { FileViewer, type ViewerFile } from '../widgets/FileViewer';
import { DocumentForm } from './DocumentForm';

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
  const { active } = useAdmin();
  const [createOpen, setCreateOpen] = useState(false);
  const [viewer, setViewer] = useState<ViewerFile | null>(null);

  const q = searchParams.get('q') || '';
  const sectionId = Number(searchParams.get('sectionId')) || null;
  const validity = searchParams.get('validity') || '';
  const page = Number(searchParams.get('_page')) || 1;
  const sort = searchParams.get('sort') || 'validUntil';
  const order = (searchParams.get('order') as 'asc' | 'desc') || 'asc';

  const { data: bundle } = useGetBundleQuery();
  const { data: summary } = useGetSummaryQuery();
  const flatSections = flatten(bundle?.sections || []);

  const params = {
    q: q || undefined,
    sectionId: sectionId || undefined,
    validity: validity || undefined,
    _page: page,
    _limit: 50,
    sort,
    order,
  };

  const { data, isFetching, isError } = useGetDocumentsQuery(params);

  const update = (patch: Record<string, string | undefined>) => {
    const next = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined || value === '') next.delete(key);
      else next.set(key, value);
    }
    if (!('_page' in patch)) next.delete('_page');
    setSearchParams(next);
  };

  const items = data?.items || [];
  const total = data?.total || 0;

  // «Открыть» в реестре показывает файл во встроенном просмотрщике, а не в новой вкладке:
  // имя и тип файла берём из карточки, чтобы вьюер понял формат
  const openMainFile = async (documentId: number, mainFileId: number) => {
    try {
      const response = await fetch(`${apiBase}/documents/${documentId}`);
      if (!response.ok) throw new Error('карточка недоступна');
      const card = await response.json();
      const file = (card.files || []).find((item: { id: number }) => item.id === mainFileId);
      setViewer({
        id: mainFileId,
        name: file?.originalName || card.regNumber || 'Документ',
        mime: file?.mime || null,
      });
    } catch {
      toast('Не удалось открыть файл', 'error');
    }
  };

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
          <Input
            placeholder="Номер, название, ключевое слово"
            defaultValue={q}
            style={{ maxWidth: 300 }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') update({ q: (event.target as HTMLInputElement).value });
            }}
          />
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
          <div className="toolbar__spacer" />
          {(q || validity || sectionId) ? (
            <Button size="s" variant="subtle" onClick={() => setSearchParams(new URLSearchParams())}>
              Сбросить
            </Button>
          ) : null}
        </div>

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
              onOpenFile={(documentId, mainFileId) => void openMainFile(documentId, mainFileId)}
              onSort={(field) => update({
                sort: field,
                order: sort === field && order === 'asc' ? 'desc' : 'asc',
              })}
            />
          )}
        </div>

        {total > 0 ? (
          <Pagination
            page={page}
            limit={50}
            total={total}
            onChange={(nextPage) => update({ _page: String(nextPage) })}
          />
        ) : null}
      </section>

      <DocumentForm open={createOpen} onClose={() => setCreateOpen(false)} />
      <FileViewer file={viewer} onClose={() => setViewer(null)} />
    </>
  );
}
