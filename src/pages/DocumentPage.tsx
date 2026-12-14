import { useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAdmin } from '../app/admin';
import {
  downloadFile, useCancelDocumentMutation, useDeleteFileMutation, useGetDocumentQuery,
  useReinstateDocumentMutation, useSetValidityMutation, useTrashDocumentMutation,
  useUploadFileMutation,
  type DocumentFull, type FileDto,
} from '../shared/api';
import {
  Button, EmptyState, Field, Input, Modal, Tabs, Textarea, ValidityDays, ValidityStamp, useConfirm,
} from '../shared/ui';
import { formatDate, formatDateTime, toast } from '../shared/lib';
import { describeAudit } from '../shared/history';
import { DocumentForm } from './DocumentForm';
import { FileViewer, type ViewerFile } from '../widgets/FileViewer';

type TabKey = 'files' | 'history';

/** Куда вернуть из карточки: последнее место в картотеке, иначе корень. */
function registryReturnPath(): string {
  try {
    const saved = window.sessionStorage.getItem('keeper:registry');
    if (saved && saved.startsWith('/') && !saved.startsWith('//')) return saved;
  } catch {
    /* приватный режим */
  }
  return '/';
}

export function DocumentPage() {
  const { id } = useParams();
  const documentId = Number(id);
  const { active } = useAdmin();
  const navigate = useNavigate();
  const { data: document, isLoading, isError } = useGetDocumentQuery(documentId, { skip: !documentId });
  const [tab, setTab] = useState<TabKey>('files');
  const [viewer, setViewer] = useState<ViewerFile | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [validityOpen, setValidityOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);

  const [trashDocument] = useTrashDocumentMutation();
  const [reinstate] = useReinstateDocumentMutation();
  const confirm = useConfirm();

  if (isLoading) return <section className="content"><p className="muted">Загрузка карточки…</p></section>;
  if (isError || !document) {
    return (
      <section className="content">
        <EmptyState
          title="Документ не найден"
          description="Возможно, он удалён или ссылка устарела."
          action={<Link to="/"><Button>К картотеке</Button></Link>}
        />
      </section>
    );
  }

  const onTrash = async () => {
    const ok = await confirm({
      title: 'Переместить в корзину?',
      description: 'Документ исчезнет из картотеки. Восстановить можно в разделе «Корзина» в админ-режиме.',
      confirmLabel: 'В корзину',
      danger: true,
    });
    if (!ok) return;
    await trashDocument(document.id).unwrap();
    toast('Документ перемещён в корзину', 'success');
    navigate(registryReturnPath());
  };

  return (
    <>
      <section className="content">
        <div style={{ marginBottom: 12 }}>
          <Link to={registryReturnPath()} className="back-link">← Картотека</Link>
        </div>

        <div className="card card--head">
          <div className="card__top">
            <div style={{ minWidth: 0 }}>
              {document.regNumber ? (
                <button
                  type="button"
                  className="card__reg"
                  title="Скопировать номер"
                  onClick={() => {
                    void navigator.clipboard.writeText(document.regNumber);
                    toast('Регистрационный номер скопирован', 'success');
                  }}
                >
                  {document.regNumber}
                </button>
              ) : (
                <span className="card__reg muted">Без регистрационного номера</span>
              )}
              <h1 className="card__title">{document.title}</h1>
            </div>
            <div style={{ marginLeft: 'auto', display: 'grid', gap: 8, justifyItems: 'end' }}>
              <ValidityStamp state={document.validityState} label={document.validityLabel} />
              {document.mainFileId ? (
                <Button
                  variant="primary"
                  onClick={() => setViewer({
                    id: document.mainFileId as number,
                    name: document.files.find((item) => item.id === document.mainFileId)?.originalName || document.regNumber || 'документ',
                  })}
                >
                  Открыть документ
                </Button>
              ) : null}
            </div>
          </div>
        </div>

        <Tabs<TabKey>
          value={tab}
          onChange={setTab}
          items={[
            { value: 'files', label: 'Файлы', count: document.files.length },
            { value: 'history', label: 'История' },
          ]}
        />

        {tab === 'files' ? <FilesTab document={document} onOpen={setViewer} /> : null}
        {tab === 'history' ? <HistoryTab document={document} /> : null}

        {/* сведения о сроках — под файлами: сначала документ, потом его учётные данные */}
        <div className="card" style={{ marginTop: 16 }}>
          <dl className="meta-grid">
            <div>
              <dt>Срок действия</dt>
              <dd>
                <span className="mono" style={{ fontSize: 15, fontWeight: 600 }}>
                  {document.validUntil ? formatDate(document.validUntil) : 'бессрочно'}
                </span>
                <div style={{ marginTop: 2 }}><ValidityDays state={document.validityState} days={document.validityDays} /></div>
              </dd>
            </div>
            <div>
              <dt>Введён в действие</dt>
              <dd className="mono">{formatDate(document.effectiveDate)}</dd>
            </div>
            <div>
              <dt>Раздел</dt>
              <dd>{document.section ? document.section.name : '—'}</dd>
            </div>
            <div>
              <dt>Файлов</dt>
              <dd className="mono">{document.files.length}</dd>
            </div>
          </dl>
        </div>

        {active ? (
          <div className="panel admin-panel" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 16 }}>
            <Button onClick={() => setValidityOpen(true)}>Продлить срок</Button>
            <Button onClick={() => setEditOpen(true)}>Редактировать</Button>
            {document.isCancelled ? (
              <Button onClick={async () => {
                await reinstate(document.id).unwrap();
                toast('Документ возвращён в действие', 'success');
              }}>
                Вернуть в действие
              </Button>
            ) : (
              <Button onClick={() => setCancelOpen(true)}>Снять с действия</Button>
            )}
            <div style={{ marginLeft: 'auto' }}>
              <Button variant="danger" onClick={() => void onTrash()}>В корзину</Button>
            </div>
          </div>
        ) : null}
      </section>

      <FileViewer file={viewer} onClose={() => setViewer(null)} />

      <DocumentForm open={editOpen} initial={document} onClose={() => setEditOpen(false)} />
      <ValidityModal open={validityOpen} document={document} onClose={() => setValidityOpen(false)} />
      <CancelModal open={cancelOpen} document={document} onClose={() => setCancelOpen(false)} />
    </>
  );
}

// ---------------------------------------------------------------- файлы

/** Цветной ярлык формата: сразу видно, что за файл в списке. */
function FileBadge({ name }: { name: string }) {
  const ext = (name.split('.').pop() || '').toUpperCase().slice(0, 4);
  const kind = /^(PDF|DJV)$/.test(ext) ? 'pdf'
    : /^DOC/.test(ext) ? 'doc'
    : /^XL/.test(ext) ? 'xls'
    : /^(JPG|JPEG|PNG)$/.test(ext) ? 'img'
    : /^(ZIP|RAR|7Z)$/.test(ext) ? 'zip'
    : 'file';
  return <span className={`file-badge file-badge--${kind}`} aria-hidden="true">{ext || 'ФАЙЛ'}</span>;
}

function FilesTab({ document, onOpen }: { document: DocumentFull; onOpen: (file: ViewerFile) => void }) {
  const { active } = useAdmin();
  const [uploadFile, uploadState] = useUploadFileMutation();
  const [deleteFile] = useDeleteFileMutation();
  const confirm = useConfirm();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);

  const onSelect = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(event.target.files || []);
    event.target.value = '';
    if (picked.length === 0) return;

    let uploaded = 0;
    const failed: string[] = [];
    setProgress({ done: 0, total: picked.length });
    for (const file of picked) {
      const form = new FormData();
      form.append('file', file);
      form.append('documentId', String(document.id));
      try {
        await uploadFile(form).unwrap();
        uploaded += 1;
      } catch {
        failed.push(file.name);
      }
      setProgress({ done: uploaded + failed.length, total: picked.length });
    }
    setProgress(null);

    if (failed.length) {
      toast(
        `Загружено ${uploaded} из ${picked.length}. Не удалось: ${failed.join(', ')}`,
        'error',
      );
    } else {
      toast(`Загружено файлов: ${uploaded}`, 'success');
    }
  };

  const openFileInViewer = (file: FileDto) => {
    onOpen({ id: file.id, name: file.originalName, mime: file.mime });
  };

  return (
    <div className="card">
      {document.files.length === 0 ? (
        <EmptyState
          title="Файлов нет"
          description={active ? 'Загрузите текст документа — диспетчер откроет его одним кликом.' : 'Файлы загружает администратор.'}
        />
      ) : (
        document.files.map((file) => (
          <div
            key={file.id}
            className="file-row file-row--clickable"
            role="button"
            tabIndex={0}
            title="Открыть в просмотрщике"
            onClick={() => openFileInViewer(file)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') openFileInViewer(file);
            }}
          >
            <FileBadge name={file.originalName} />
            <div className="file-row__name">{file.originalName}</div>
            <div className="file-row__actions">
              <Button
                size="s"
                variant="primary"
                onClick={(event) => {
                  event.stopPropagation();
                  downloadFile(file.id, file.originalName);
                }}
              >
                Скачать
              </Button>
              {active ? (
                <Button
                  size="s"
                  variant="danger"
                  onClick={async (event) => {
                    event.stopPropagation();
                    const ok = await confirm({
                      title: 'Удалить файл?',
                      description: file.originalName,
                      confirmLabel: 'Удалить',
                      danger: true,
                    });
                    if (!ok) return;
                    await deleteFile(file.id).unwrap();
                    toast('Файл удалён', 'success');
                  }}
                >
                  Удалить
                </Button>
              ) : null}
            </div>
          </div>
        ))
      )}

      {active ? (
        <div style={{ marginTop: 14 }}>
          <Button
            variant="primary"
            loading={Boolean(progress)}
            onClick={() => fileInputRef.current?.click()}
          >
            {progress ? `Загрузка ${progress.done}/${progress.total}` : '+ документ'}
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            hidden
            multiple
            onChange={(event) => void onSelect(event)}
          />
          <div className="muted" style={{ marginTop: 6, fontSize: 12 }}>
            pdf, docx, xlsx, jpg, zip — до 50 МБ; можно выбрать несколько
          </div>
        </div>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- история
function HistoryTab({ document }: { document: DocumentFull }) {
  if (document.history.length === 0) {
    return <div className="card"><EmptyState title="История пуста" /></div>;
  }
  return (
    <div className="card timeline">
      {document.history.map((entry) => {
        const event = describeAudit(entry);
        return (
          <div key={entry.id} className="timeline__item">
            <div className="timeline__date">{formatDateTime(entry.at)}</div>
            <div>
              <b>{event.title}</b>
              {event.details.map((line, index) => (
                <div key={index} className="timeline__details">{line}</div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------- модалки
function ValidityModal({ open, document, onClose }: {
  open: boolean; document: DocumentFull; onClose: () => void;
}) {
  const [setValidity, state] = useSetValidityMutation();
  const [validUntil, setValidUntil] = useState(document.validUntil || '');
  const [note, setNote] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setError(null);
    if (!note.trim()) return setError('Укажите основание продления');
    const form = new FormData();
    if (validUntil) form.append('validUntil', validUntil);
    form.append('note', note.trim());
    if (file) form.append('file', file);
    try {
      await setValidity({ id: document.id, body: form }).unwrap();
      toast('Срок действия обновлён', 'success');
      setNote('');
      setFile(null);
      onClose();
    } catch (submitError) {
      setError((submitError as { data?: { error?: string } })?.data?.error || 'Не удалось изменить срок');
    }
  };

  return (
    <Modal
      open={open}
      title="Продлить срок действия"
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
        Сейчас: {document.validUntil ? formatDate(document.validUntil) : 'бессрочно'}
        {document.validityDays !== null ? ` · ${document.validityDays < 0 ? 'просрочен' : 'осталось'} ${Math.abs(document.validityDays)} дн.` : ''}
      </p>
      <Field label="Основание" hint="Приказ, служебная записка — попадёт в историю">
        <Textarea value={note} onChange={(event) => setNote(event.target.value)} autoFocus />
      </Field>
      <Field label="Действует до" hint="Оставьте пустым, чтобы сделать документ бессрочным">
        <Input type="date" value={validUntil} onChange={(event) => setValidUntil(event.target.value)} />
      </Field>
      <Field label="Скан основания" hint="PDF, попадёт в файлы карточки">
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

function CancelModal({ open, document, onClose }: {
  open: boolean; document: DocumentFull; onClose: () => void;
}) {
  const [cancel, state] = useCancelDocumentMutation();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setError(null);
    try {
      await cancel({ id: document.id, reason }).unwrap();
      toast('Документ снят с действия', 'success');
      onClose();
      setReason('');
    } catch (submitError) {
      setError((submitError as { data?: { error?: string } })?.data?.error || 'Не удалось снять документ');
    }
  };

  return (
    <Modal
      open={open}
      title="Снять с действия"
      onClose={onClose}
      footer={(
        <>
          <Button onClick={onClose}>Отмена</Button>
          <Button variant="danger" loading={state.isLoading} onClick={() => void submit()}>Снять</Button>
        </>
      )}
    >
      {error ? <div className="notice notice--danger" style={{ marginBottom: 10 }}>{error}</div> : null}
      <p className="modal__text">
        Документ останется в картотеке со статусом «Снят», но перестанет считаться действующим.
      </p>
      <Field label="Причина" hint="Обязательна, попадёт в историю">
        <Textarea value={reason} onChange={(event) => setReason(event.target.value)} />
      </Field>
    </Modal>
  );
}
