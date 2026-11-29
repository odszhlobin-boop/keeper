import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAdmin } from '../app/admin';
import {
  apiBase, useGetValidityQueueQuery, useSetValidityMutation,
  type DocumentListItem,
} from '../shared/api';
import { Button, EmptyState, Field, Input, Modal, SkeletonRows, ValidityDays, ValidityStamp } from '../shared/ui';
import { formatDate, toast } from '../shared/lib';
import { FileViewer, type ViewerFile } from '../widgets/FileViewer';

type Bucket = 'expired' | 'expiring' | 'upcoming';

const BUCKETS: Array<{ key: Bucket; label: string; tone: string }> = [
  { key: 'expired', label: 'Срок истёк', tone: 'counter--overdue' },
  { key: 'expiring', label: 'Истекают в 30 дней', tone: 'counter--soon' },
  { key: 'upcoming', label: 'Истекают в 90 дней', tone: '' },
];

export function ValidityPage() {
  const { active } = useAdmin();
  const [bucket, setBucket] = useState<Bucket>('expired');
  const [target, setTarget] = useState<DocumentListItem | null>(null);
  const [viewer, setViewer] = useState<ViewerFile | null>(null);
  const { data, isFetching } = useGetValidityQueueQuery();

  const items = data ? data[bucket] : [];
  const counts = data?.counts;

  // файл открывается во встроенном просмотрщике: имя и тип берём из карточки
  const openCard = async (documentId: number, mainFileId: number) => {
    try {
      const response = await fetch(`${apiBase}/documents/${documentId}`);
      if (!response.ok) throw new Error('карточка недоступна');
      const card = await response.json();
      const file = (card.files || []).find((entry: { id: number }) => entry.id === mainFileId);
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
      <section className="content">
        <div className="page-head">
          <div>
            <h1 className="page-title">Сроки действия</h1>
            <p className="page-sub">
              Контроль актуальности картотеки: что просрочено, что истекает и что скоро потребует продления
            </p>
          </div>
          <div className="page-head__actions">
            <Link to="/"><Button>К картотеке</Button></Link>
          </div>
        </div>

        <div className="counters">
          {BUCKETS.map((entry) => (
            <button
              key={entry.key}
              type="button"
              className={`counter ${entry.tone}${bucket === entry.key ? ' counter--active' : ''}`}
              onClick={() => setBucket(entry.key)}
            >
              <div className="counter__value">{counts ? counts[entry.key] : '—'}</div>
              <div className="counter__label">{entry.label}</div>
            </button>
          ))}
        </div>

        <div className="table-wrap">
          {isFetching && items.length === 0 ? (
            <SkeletonRows rows={6} />
          ) : items.length === 0 ? (
            <EmptyState
              title={
                bucket === 'expired'
                  ? 'Просроченных документов нет'
                  : bucket === 'expiring'
                    ? 'В ближайшие 30 дней ничего не истекает'
                    : 'В ближайшие 90 дней ничего не истекает'
              }
              description="Картотека актуальна."
            />
          ) : (
            <table className="data">
              <caption className="sr-only">Документы по сроку действия</caption>
              <thead>
                <tr>
                  <th scope="col">Действует до</th>
                  <th scope="col">Документ</th>
                  <th scope="col">Раздел</th>
                  <th scope="col">Состояние</th>
                  <th scope="col">Действия</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <div className="mono">{formatDate(item.validUntil)}</div>
                      <ValidityDays state={item.validityState} days={item.validityDays} />
                    </td>
                    <td>
                      <Link to={`/documents/${item.id}`}><b>{item.regNumber}</b></Link>
                      <div className="muted" style={{ fontSize: 12 }}>{item.title}</div>
                    </td>
                    <td className="muted" style={{ fontSize: 12.5 }}>{item.section?.name || '—'}</td>
                    <td><ValidityStamp state={item.validityState} label={item.validityLabel} compact /></td>
                    <td>
                      <div style={{ display: 'flex', gap: 6 }}>
                        {item.mainFileId ? (
                          <Button size="s" onClick={() => void openCard(item.id, item.mainFileId as number)}>Открыть</Button>
                        ) : null}
                        {active ? (
                          <Button size="s" variant="primary" onClick={() => setTarget(item)}>Продлить</Button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>

      <ExtendModal item={target} onClose={() => setTarget(null)} />
      <FileViewer file={viewer} onClose={() => setViewer(null)} />
    </>
  );
}

function ExtendModal({ item, onClose }: { item: DocumentListItem | null; onClose: () => void }) {
  const [setValidity, state] = useSetValidityMutation();
  const [validUntil, setValidUntil] = useState('');
  const [note, setNote] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!item) return null;

  const submit = async () => {
    setError(null);
    if (!note.trim()) return setError('Укажите основание продления');
    const form = new FormData();
    if (validUntil) form.append('validUntil', validUntil);
    form.append('note', note.trim());
    if (file) form.append('file', file);
    try {
      await setValidity({ id: item.id, body: form }).unwrap();
      toast('Срок действия продлён', 'success');
      onClose();
      setValidUntil('');
      setNote('');
      setFile(null);
    } catch (submitError) {
      setError((submitError as { data?: { error?: string } })?.data?.error || 'Не удалось продлить срок');
    }
  };

  return (
    <Modal
      open
      title={`Продлить · ${item.regNumber}`}
      onClose={onClose}
      footer={(
        <>
          <Button onClick={onClose}>Отмена</Button>
          <Button variant="primary" loading={state.isLoading} onClick={() => void submit()}>Сохранить</Button>
        </>
      )}
    >
      {error ? <div className="notice notice--danger" style={{ marginBottom: 10 }}>{error}</div> : null}
      <p className="modal__text">
        {item.title}
        <br />
        Текущий срок: {item.validUntil ? formatDate(item.validUntil) : 'бессрочно'}
        {item.validityDays !== null
          ? ` · ${item.validityDays < 0 ? 'просрочен' : 'осталось'} ${Math.abs(item.validityDays)} дн.`
          : ''}
      </p>
      <Field label="Основание" hint="Приказ, служебная записка — попадёт в историю">
        <Input value={note} onChange={(event) => setNote(event.target.value)} autoFocus />
      </Field>
      <Field label="Новый срок действия">
        <Input type="date" value={validUntil} onChange={(event) => setValidUntil(event.target.value)} />
      </Field>
      <Field label="Скан основания" hint="PDF, попадёт в файлы карточки документа">
        <input
          className="input"
          type="file"
          accept="application/pdf,.pdf"
          onChange={(event) => setFile(event.target.files?.[0] || null)}
        />
      </Field>
    </Modal>
  );
}