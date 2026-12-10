import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAdmin } from '../app/admin';
import { useChangeAdminPasswordMutation, useGetSummaryQuery } from '../shared/api';
import { Button, EmptyState, Field, PasswordInput, useConfirm } from '../shared/ui';
import { formatBytes, formatDate, formatDateTime, getAdminToken, toast } from '../shared/lib';
import { getStorageInfo, useOfflineSync } from '../shared/offline';

interface VersionInfo {
  version: string;
  build: string;
  apiVersion: string;
  mode: string;
}

function apiBase(): string {
  return `${import.meta.env.BASE_URL.replace(/\/$/, '')}/api/v1`;
}

export function AdminSettingsPage() {
  const { active, drop } = useAdmin();
  const [change, state] = useChangeAdminPasswordMutation();
  const { data: summary } = useGetSummaryQuery();
  const confirm = useConfirm();
  const [currentPassword, setCurrent] = useState('');
  const [nextPassword, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [dbBusy, setDbBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [version, setVersion] = useState<VersionInfo | null>(null);
  const { lastSync, lastOffline, progress: offlineProgress, sync: syncOffline } = useOfflineSync();
  const [storage, setStorage] = useState<{ usage: number; quota: number } | null>(null);
  const [fileCheck, setFileCheck] = useState<{
    total: number; missingCount: number; missing: Array<{ id: number; documentId: number; name: string }>;
  } | null>(null);
  const [fileCheckBusy, setFileCheckBusy] = useState(false);

  // версия ПО — публичный /version рядом с /healthz
  useEffect(() => {
    const base = import.meta.env.BASE_URL.replace(/\/$/, '');
    fetch(`${base}/version`)
      .then((response) => (response.ok ? response.json() : null))
      .then(setVersion)
      .catch(() => {});
  }, []);

  // занятое место в кэше обновляем после каждой синхронизации
  useEffect(() => {
    void getStorageInfo().then(setStorage);
  }, [offlineProgress]);

  const runOfflineSync = async () => {
    try {
      const result = await syncOffline();
      if (!result) return;
      toast(
        result.failed
          ? `Офлайн-копия: ${result.documents} документов, ошибок ${result.failed}`
          : `Офлайн-копия обновлена: ${result.documents} документов`,
        result.failed ? 'error' : 'success',
      );
    } catch {
      toast('Не удалось обновить офлайн-копию — проверьте связь с сервером', 'error');
    }
  };

  /** Сверка записей базы с диском: нет ли «битых ссылок» на файлы. */
  const runFileCheck = async () => {
    setFileCheckBusy(true);
    try {
      const token = getAdminToken();
      const response = await fetch(`${apiBase()}/admin/files/check`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || 'Не удалось проверить файлы');
      setFileCheck(body);
    } catch (checkError) {
      toast((checkError as Error).message || 'Не удалось проверить файлы', 'error');
    } finally {
      setFileCheckBusy(false);
    }
  };

  if (!active) {
    return (
      <section className="content">
        <EmptyState
          title="Нужен режим администратора"
          description="Включите админ-режим кнопкой в шапке."
          action={<Link to="/"><Button>К картотеке</Button></Link>}
        />
      </section>
    );
  }

  /**
   * Выгрузка базы. full=true — пакет «база + файлы документов» одним .zip
   * (для переноса на другой компьютер); false — только записи, .fbk.
   */
  const exportDatabase = async (full: boolean) => {
    setDbBusy(true);
    try {
      const token = getAdminToken();
      const response = await fetch(`${apiBase()}/admin/db/export${full ? '/full' : ''}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!response.ok) throw new Error('Не удалось выгрузить базу');
      const blob = await response.blob();
      const stamp = new Date().toISOString().slice(0, 10);
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = full ? `keeper-full-backup-${stamp}.zip` : `keeper-backup-${stamp}.fbk`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 5000);
      toast(
        full
          ? 'Полный пакет скачан: база и файлы документов. Переносите на другой компьютер именно его'
          : 'Резервная копия базы скачана (.fbk, без файлов)',
        'success',
      );
    } catch (exportError) {
      toast((exportError as Error).message || 'Не удалось выгрузить базу', 'error');
    } finally {
      setDbBusy(false);
    }
  };

  const importDatabase = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    const fullArchive = /\.zip$/i.test(file.name);
    const ok = await confirm({
      title: 'Заменить базу этой копией?',
      description: fullArchive
        ? 'Полный архив: база будет заменена, файлы документов скопируются в папку сервера. Прежняя база останется рядом как резервная.'
        : 'Копия .fbk: будут заменены только записи базы, файлы документов не переносятся. Прежняя база останется рядом как резервная.',
      confirmLabel: 'Импортировать',
      danger: true,
    });
    if (!ok) return;

    setDbBusy(true);
    try {
      const token = getAdminToken();
      const form = new FormData();
      form.append('file', file);
      const response = await fetch(`${apiBase()}/admin/db/import`, {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: form,
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || 'Не удалось импортировать базу');
      if (body.missingFiles > 0) {
        toast(
          `База заменена: документов ${body.documents}, но файлов нет на диске: ${body.missingFiles}. `
          + 'Скопируйте папку файлов с прежнего сервера (проверка — ниже).',
          'error',
        );
      } else if (body.filesCopied > 0) {
        toast(`База заменена: документов ${body.documents}, файлов скопировано: ${body.filesCopied}`, 'success');
      } else {
        toast(`База заменена: документов ${body.documents}`, 'success');
      }
      setTimeout(() => window.location.reload(), 1200);
    } catch (importError) {
      toast((importError as Error).message || 'Не удалось импортировать базу', 'error');
    } finally {
      setDbBusy(false);
    }
  };

  const submit = async () => {
    setError(null);
    if (nextPassword !== repeat) return setError('Пароли не совпадают');
    if (nextPassword.length < 4) return setError('Пароль короче 4 символов');
    try {
      await change({ currentPassword, nextPassword }).unwrap();
      toast('Пароль администратора изменён', 'success');
      setCurrent('');
      setNext('');
      setRepeat('');
    } catch (submitError) {
      setError((submitError as { data?: { error?: string } })?.data?.error || 'Не удалось сменить пароль');
    }
  };

  return (
    <section className="content">
      <div className="page-head">
        <div>
          <h1 className="page-title">Настройки</h1>
          <p className="page-sub">Пароль админ-режима и состояние картотеки</p>
        </div>
        <div className="page-head__actions">
          <Button onClick={() => void drop()}>Выключить админ-режим</Button>
        </div>
      </div>

      <div className="split">
        <div className="panel">
          <h2 className="panel__title">Смена пароля админ-режима</h2>
          {error ? <div className="notice notice--danger" style={{ marginBottom: 10 }}>{error}</div> : null}
          <Field label="Текущий пароль">
            <PasswordInput value={currentPassword} onChange={(event) => setCurrent(event.target.value)} />
          </Field>
          <Field label="Новый пароль">
            <PasswordInput value={nextPassword} onChange={(event) => setNext(event.target.value)} />
          </Field>
          <Field label="Повтор нового пароля">
            <PasswordInput value={repeat} onChange={(event) => setRepeat(event.target.value)} />
          </Field>
          <div style={{ marginTop: 'auto', paddingTop: 12 }}>
            <Button variant="primary" loading={state.isLoading} onClick={() => void submit()}>Сменить пароль</Button>
          </div>
        </div>

        <div className="panel">
          <h2 className="panel__title">Состояние картотеки</h2>
          <dl className="meta-grid meta-grid--three">
            <div>
              <dt>Документов</dt>
              <dd className="mono">{summary?.total ?? '—'}</dd>
            </div>
            <div>
              <dt>Действующих</dt>
              <dd className="mono">{summary?.validity.active ?? '—'}</dd>
            </div>
            <div>
              <dt>Истекающих (30 дней)</dt>
              <dd className="mono">{summary?.validity.expiring ?? '—'}</dd>
            </div>
            <div>
              <dt>Просроченных</dt>
              <dd className="mono">{summary?.validity.expired ?? '—'}</dd>
            </div>
            <div>
              <dt>Бессрочных</dt>
              <dd className="mono">{summary?.validity.perpetual ?? '—'}</dd>
            </div>
            <div>
              <dt>Ближайший срок</dt>
              <dd className="mono">{formatDate(summary?.nearestValidUntil)}</dd>
            </div>
            <div>
              <dt>Файлов</dt>
              <dd className="mono">{summary?.files.count ?? '—'}</dd>
            </div>
            <div>
              <dt>Объём файлов</dt>
              <dd className="mono">{summary ? formatBytes(summary.files.bytes) : '—'}</dd>
            </div>
            <div>
              <dt>Разделов</dt>
              <dd className="mono">{summary?.sections ?? '—'}</dd>
            </div>
          </dl>
          <p className="notice" style={{ marginTop: 12 }}>
            Пароль админ-режима хранится только в виде хеша в таблице настроек. Смена пароля не выключает
            текущую сессию — завершите её кнопкой «Выключить», если это необходимо.
          </p>
        </div>
      </div>

      <div className="panel" style={{ marginTop: 12 }}>
        <h2 className="panel__title">Офлайн-доступ</h2>
        <p className="muted" style={{ marginTop: 0 }}>
          Приложение можно установить как PWA. Кнопка ниже заранее загружает реестр и карточки:
          без сети они откроются из кэша браузера. Копия обновляется автоматически не чаще
          одного раза в 5 дней и по этой кнопке. Файлы документов доступны офлайн только после
          того, как их открывали; поиск по тексту без сети не работает — он выполняется на сервере.
        </p>
        <dl className="meta-grid meta-grid--three">
          <div>
            <dt>Копия обновлена</dt>
            <dd className="mono">{(lastOffline || lastSync) ? formatDateTime(lastOffline || lastSync) : '—'}</dd>
          </div>
          <div>
            <dt>Занято кэшем</dt>
            <dd className="mono">{storage ? formatBytes(storage.usage) : '—'}</dd>
          </div>
          <div>
            <dt>Доступно браузеру</dt>
            <dd className="mono">{storage ? formatBytes(storage.quota) : '—'}</dd>
          </div>
        </dl>
        <div style={{ marginTop: 12 }}>
          <Button loading={Boolean(offlineProgress)} onClick={() => void runOfflineSync()}>
            {offlineProgress
              ? `Сохранение ${offlineProgress.done}/${offlineProgress.total}`
              : 'Обновить офлайн-данные'}
          </Button>
        </div>
      </div>

      <div className="panel" style={{ marginTop: 12 }}>
        <h2 className="panel__title">Резервная копия и перенос базы</h2>
        <p className="muted" style={{ marginTop: 0 }}>
          <b>Полный пакет</b> (.zip) содержит базу и все файлы документов — переносите на другой
          компьютер его, карточки откроются сразу. <b>Только база</b> (.fbk) — быстрый бэкап записей
          без файлов. Импорт понимает оба формата; прежняя база остаётся рядом с файлом базы как
          <span className="mono"> .before-import-…</span>.
        </p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <Button loading={dbBusy} variant="primary" onClick={() => void exportDatabase(true)}>
            Скачать всё: база + файлы (.zip)
          </Button>
          <Button loading={dbBusy} onClick={() => void exportDatabase(false)}>
            Скачать только базу (.fbk)
          </Button>
          <Button loading={dbBusy} variant="danger" onClick={() => fileInputRef.current?.click()}>
            Импортировать базу
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".fbk,.zip"
            hidden
            onChange={(event) => void importDatabase(event)}
          />
        </div>
      </div>

      <div className="panel" style={{ marginTop: 12 }}>
        <h2 className="panel__title">Проверка файлов</h2>
        <p className="muted" style={{ marginTop: 0 }}>
          Сверяет записи базы с папкой файлов сервера. Так видно «битые ссылки» — например,
          после импорта базы с другого сервера: записи переехали, а сами файлы остались
          в папке прежнего сервера (по умолчанию <span className="mono">C:\KEEPER\files</span>).
        </p>
        <Button loading={fileCheckBusy} onClick={() => void runFileCheck()}>
          Проверить файлы на диске
        </Button>
        {fileCheck ? (
          fileCheck.missingCount === 0 ? (
            <p className="notice" style={{ marginTop: 12 }}>
              Все файлы на месте: {fileCheck.total} из {fileCheck.total}.
            </p>
          ) : (
            <div className="notice notice--danger" style={{ marginTop: 12 }}>
              <b>Нет на диске: {fileCheck.missingCount} из {fileCheck.total}.</b>
              <p style={{ marginTop: 6 }}>
                Записи есть в базе, но сами файлы отсутствуют в папке сервера. Документы
                открываются с ошибкой «файл не найден». Скопируйте папку файлов с прежнего
                сервера целиком или загрузите файлы в карточки заново.
              </p>
              <div className="missing-files">
                {fileCheck.missing.slice(0, 30).map((missing) => (
                  <div key={missing.id} className="mono">
                    карточка {missing.documentId} · {missing.name}
                  </div>
                ))}
                {fileCheck.missingCount > 30 ? (
                  <div>…и ещё {fileCheck.missingCount - 30}</div>
                ) : null}
              </div>
            </div>
          )
        ) : null}
      </div>

      <div className="panel" style={{ marginTop: 12 }}>
        <h2 className="panel__title">Версия программного обеспечения</h2>
        <dl className="meta-grid">
          <div>
            <dt>Версия</dt>
            <dd className="mono">{version ? version.version : '—'}</dd>
          </div>
          <div>
            <dt>Сборка</dt>
            <dd className="mono">{version ? version.build : '—'}</dd>
          </div>
          <div>
            <dt>Режим</dt>
            <dd className="mono">{version ? version.mode : '—'}</dd>
          </div>
          <div>
            <dt>Версия API</dt>
            <dd className="mono">{version ? version.apiVersion : '—'}</dd>
          </div>
        </dl>
        <p className="muted" style={{ marginBottom: 0 }}>
          Версию задаёт <span className="mono">package.json</span> серверной части; номер сборки —
          переменная окружения <span className="mono">BUILD_ID</span> (по умолчанию «dev»).
        </p>
      </div>
    </section>
  );
}
