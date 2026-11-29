import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAdmin } from '../app/admin';
import { useChangeAdminPasswordMutation, useGetSummaryQuery } from '../shared/api';
import { Button, EmptyState, Field, PasswordInput } from '../shared/ui';
import { formatBytes, formatDate, toast } from '../shared/lib';

export function AdminSettingsPage() {
  const { active, drop } = useAdmin();
  const [change, state] = useChangeAdminPasswordMutation();
  const { data: summary } = useGetSummaryQuery();
  const [currentPassword, setCurrent] = useState('');
  const [nextPassword, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [error, setError] = useState<string | null>(null);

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
          <Button variant="primary" loading={state.isLoading} onClick={() => void submit()}>Сменить пароль</Button>
        </div>

        <div className="panel">
          <h2 className="panel__title">Состояние картотеки</h2>
          <dl className="meta-grid">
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
    </section>
  );
}
