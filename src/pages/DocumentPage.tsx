import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAdmin } from '../app/admin';
import {
  downloadFile, openFile, useCancelDocumentMutation, useDeleteFileMutation, useGetDocumentQuery,
  useExtractTextMutation, useReinstateDocumentMutation, useSetValidityMutation, useTrashDocumentMutation,
  useUploadFileMutation,
  type DocumentFull,
} from '../shared/api';
import {
  Button, EmptyState, Field, Input, Modal, Tabs, Textarea, ValidityDays, ValidityStamp, useConfirm,
} from '../shared/ui';
import { formatBytes, formatDate, formatDateTime, toast } from '../shared/lib';
import { DocumentForm } from './DocumentForm';
import { FileViewer, type ViewerFile } from '../widgets/FileViewer';
import { ArrowButton } from '../shared/ArrowButton';

type TabKey = 'files' | 'text' | 'history';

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
    navigate('/');
  };

  return (
    <>
      <section className="content">
        <div style={{ marginBottom: 12 }}>
          <Link to="/" className="back-link">← Картотека</Link>
        </div>

        <div className="card card--head">
          <div className="card__top">
            <div style={{ minWidth: 0 }}>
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
              <h1 className="card__title">{document.title}</h1>
            </div>
            <div style={{ marginLeft: 'auto', display: 'grid', gap: 8, justifyItems: 'end' }}>
              <ValidityStamp state={document.validityState} label={document.validityLabel} />
              {document.mainFileId ? (
                <Button
                  variant="primary"
                  onClick={() => setViewer({
                    id: document.mainFileId as number,
                    name: document.files.find((item) => item.id === document.mainFileId)?.originalName || document.regNumber,
                  })}
                >
                  Открыть документ
                </Button>
              ) : null}
            </div>
          </div>

          {document.annotation ? <p style={{ margin: 0, maxWidth: '90ch' }}>{document.annotation}</p> : null}
        </div>

        <Tabs<TabKey>
          value={tab}
          onChange={setTab}
          items={[
            { value: 'files', label: 'Файлы', count: document.files.length },
            { value: 'text', label: 'Текст' },
            { value: 'history', label: 'История' },
          ]}
        />

        {tab === 'files' ? <FilesTab document={document} onOpen={setViewer} /> : null}
        {tab === 'text' ? <TextTab document={document} /> : null}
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

          {document.tags.length > 0 ? (
            <div className="tag-list" style={{ marginTop: 14 }}>
              {document.tags.map((tag) => <span key={tag.id} className="chip chip--static">{tag.name}</span>)}
            </div>
          ) : null}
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
function FilesTab({ document, onOpen }: { document: DocumentFull; onOpen: (file: ViewerFile) => void }) {
  const { active } = useAdmin();
  const [uploadFile, uploadState] = useUploadFileMutation();
  const [deleteFile] = useDeleteFileMutation();
  const [kind, setKind] = useState('MAIN');
  const confirm = useConfirm();

  const onSelect = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const form = new FormData();
    form.append('file', file);
    form.append('documentId', String(document.id));
    form.append('kind', kind);
    try {
      await uploadFile(form).unwrap();
      toast('Файл загружен', 'success');
    } catch (error) {
      toast((error as { data?: { error?: string } })?.data?.error || 'Не удалось загрузить файл', 'error');
    }
    event.target.value = '';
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
          <div key={file.id} className="file-row">
            <div>
              <div className="file-row__name">{file.originalName}</div>
              <div className="file-row__meta">
                {file.kind === 'MAIN' ? 'основной · ' : file.kind === 'APP' ? 'приложение · ' : ''}
                {formatBytes(file.sizeBytes)} · {file.sha256 ? file.sha256.slice(0, 12) : '—'} · {formatDateTime(file.uploadedAt)}
              </div>
            </div>
            <div className="file-row__actions">
              <ArrowButton size="s" text="Открыть" onClick={() => onOpen({ id: file.id, name: file.originalName, mime: file.mime })} />
              <Button size="s" onClick={() => downloadFile(file.id, file.originalName)}>Скачать</Button>
              {active ? (
                <Button
                  size="s"
                  variant="danger"
                  onClick={async () => {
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
        <div style={{ marginTop: 14, display: 'grid', gap: 10 }}>
          <label className="dropzone" style={{ cursor: 'pointer' }}>
            {uploadState.isLoading ? 'Загрузка…' : 'Перетащите файл или нажмите для выбора (pdf, docx, xlsx, jpg, zip)'}
            <input type="file" hidden onChange={(event) => void onSelect(event)} />
          </label>
          <div className="tag-list">
            {[
              { value: 'MAIN', label: 'основной текст' },
              { value: 'APP', label: 'приложение' },
              { value: 'OTHER', label: 'прочее' },
            ].map((option) => (
              <button
                key={option.value}
                type="button"
                className={`chip${kind === option.value ? ' chip--active' : ''}`}
                onClick={() => setKind(option.value)}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- текст документа
function TextTab({ document }: { document: DocumentFull }) {
  const { active } = useAdmin();
  const [extract, state] = useExtractTextMutation();
  const info = document.textInfo;
  const hasText = info && info.chars > 0;

  const run = async () => {
    try {
      const result = await extract(document.id).unwrap();
      toast(
        result.chars > 0
          ? `Извлечено ${result.chars} символов с ${result.pages} страниц`
          : 'Текстовый слой не найден — документ является сканом, нужен OCR',
        result.chars > 0 ? 'success' : 'warning'
      );
    } catch (error) {
      toast((error as { data?: { error?: string } })?.data?.error || 'Не удалось извлечь текст', 'error');
    }
  };

  return (
    <div className="card">
      <div className="text-summary">
        <div>
          <div className="text-summary__title">
            {hasText ? 'Текстовый слой' : 'Текста нет'}
          </div>
          <div className="text-summary__sub">
            {hasText
              ? `${info.chars.toLocaleString('ru-RU')} символов · ${info.pages} страниц${info.extractedAt ? ` · извлечено ${formatDateTime(info.extractedAt)}` : ''}`
              : 'Документ распознан как скан: поиск по содержимому работает только по названию и тегам'}
          </div>
        </div>
        {active ? (
          <Button size="s" loading={state.isLoading} onClick={() => void run()}>
            {hasText ? 'Извлечь заново' : 'Извлечь текст'}
          </Button>
        ) : null}
      </div>

      {document.text && document.text.preview ? (
        <pre className="text-preview">{document.text.preview}</pre>
      ) : (
        <p className="muted" style={{ margin: '12px 0 0', fontSize: 12 }}>
          {hasText ? 'Предпросмотр недоступен.' : 'Для сканов текст появляется после распознавания (OCR).'}
        </p>
      )}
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
      {document.history.map((entry) => (
        <div key={entry.id} className="timeline__item">
          <div className="timeline__date">{formatDateTime(entry.at)}</div>
          <div>
            <b>{entry.action}</b>
            <span className="muted"> · {entry.entity || '—'}{entry.entityId ? ` #${entry.entityId}` : ''}</span>
            {entry.payload ? (
              <pre className="mono" style={{
                margin: '6px 0 0', fontSize: 11.5, whiteSpace: 'pre-wrap', color: 'var(--muted)',
              }}>
                {JSON.stringify(entry.payload, null, 0)}
              </pre>
            ) : null}
          </div>
        </div>
      ))}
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
