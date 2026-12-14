import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAdmin } from '../app/admin';
import { useGetSummaryQuery } from '../shared/api';
import { Button, Field, Modal, PasswordInput } from '../shared/ui';
import { formatDateTime, toast } from '../shared/lib';
import { useOfflineSync } from '../shared/offline';
import { LogoMark } from './LogoMark';

/** Событие Chrome «можно установить приложение». В стандарт DOM пока не попало. */
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

/** Иконка в стиле Fluent: контур 16 px, скругления 1.5. */
function LockIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="3.5" y="7" width="9" height="6.5" rx="1.5" stroke="currentColor" strokeWidth="1.2" />
      <path d="M5.5 7V5.25a2.5 2.5 0 0 1 5 0V7" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  );
}

export function Shell() {
  const { active, busy, elevate, drop } = useAdmin();
  const [loginOpen, setLoginOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [search, setSearch] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const location = useLocation();
  const { data: summary } = useGetSummaryQuery();
  const [serverDown, setServerDown] = useState(false);
  const [installEvent, setInstallEvent] = useState<BeforeInstallPromptEvent | null>(null);
  const { lastSync, lastOffline, progress: syncing, sync: syncOffline } = useOfflineSync();

  // поле в шапке показывает действующий фильтр поиска, в том числе из ссылки
  useEffect(() => {
    setSearch(new URLSearchParams(location.search).get('q') || '');
  }, [location.search]);

  /** Заранее прогружает реестр и карточки, чтобы они открылись без сети. */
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

  // Установка как приложение: браузер сам решает, когда предложить,
  // мы лишь показываем кнопку, если он это предложил
  useEffect(() => {
    const onPrompt = (event: Event) => {
      event.preventDefault();
      setInstallEvent(event as BeforeInstallPromptEvent);
    };
    const onInstalled = () => setInstallEvent(null);
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  // «Документы» — это и картотека, и карточка документа: подсвечиваем оба
  const documentsActive = location.pathname === '/' || location.pathname.startsWith('/documents');

  // Живость сервера проверяем сами: при обрыве показываем полосу и работаем
  // на сохранённых данных (их отдаёт сервис-воркер)
  useEffect(() => {
    let stopped = false;
    const ping = async () => {
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 4000);
      try {
        const response = await fetch(`${import.meta.env.BASE_URL}healthz`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!stopped) setServerDown(!response.ok);
      } catch {
        if (!stopped) setServerDown(true);
      } finally {
        window.clearTimeout(timeout);
      }
    };
    void ping();
    const timer = window.setInterval(() => void ping(), 15000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, []);

  const reviewCount = summary ? summary.validity.expired + summary.validity.expiring : 0;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isTyping = target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
      if (event.key === '/' && !isTyping) {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  const submitLogin = async () => {
    try {
      await elevate(password);
      setPassword('');
      setLoginOpen(false);
    } catch (error) {
      const message = (error as { data?: { error?: string } })?.data?.error || 'Неверный пароль';
      toast(message, 'error');
    }
  };

  return (
    <div className="app">
      <header className="app-header">
        <Link to="/" className="wordmark" style={{ color: 'inherit', textDecoration: 'none' }}>
          <LogoMark />
          <span className="wordmark__text">
            <span className="wordmark__title">KEEPER</span>
            <span className="wordmark__sub">оперативная документация</span>
          </span>
        </Link>

        <nav className="header-nav">
          <Link to="/" aria-current={documentsActive ? 'page' : undefined}>Документы</Link>
          <NavLink to="/validity">
            Сроки действия
            {reviewCount > 0 ? (
              <span className="nav-badge" title={`Требуют внимания: ${reviewCount}`}>{reviewCount}</span>
            ) : null}
          </NavLink>
          {active ? <NavLink to="/trash">Корзина</NavLink> : null}
          {active ? <NavLink to="/admin/reference">Справочники</NavLink> : null}
          {active ? <NavLink to="/admin/settings">Админ-панель</NavLink> : null}
        </nav>

        <div className="header-search">
          <input
            ref={searchRef}
            className="input"
            placeholder="Поиск по номеру, названию и тексту…  /"
            value={search}
            onChange={(event) => {
              const value = event.target.value;
              setSearch(value);
              // стёрли запрос — фильтр снимается сразу, без Enter
              if (value.trim() === '' && new URLSearchParams(location.search).has('q')) {
                navigate('/', { replace: true });
              }
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                const value = search.trim();
                navigate(value ? `/?q=${encodeURIComponent(value)}` : '/');
              }
            }}
          />
        </div>

        <div className="header-actions">
          {installEvent ? (
            <Button
              size="s"
              variant="subtle"
              onClick={async () => {
                await installEvent.prompt();
                setInstallEvent(null);
              }}
            >
              Установить
            </Button>
          ) : null}
          {!serverDown ? (
            <Button
              size="s"
              variant="subtle"
              loading={Boolean(syncing)}
              title={(lastOffline || lastSync)
                ? `Офлайн-копия обновлена: ${formatDateTime(lastOffline || lastSync)}`
                : 'Сохранить данные для работы без сети'}
              onClick={() => void runOfflineSync()}
            >
              {syncing ? `${syncing.done}/${syncing.total}` : 'Офлайн-копия'}
            </Button>
          ) : null}
          {active ? <span className="admin-badge">Админ-режим</span> : null}
          {active ? (
            <Button size="s" onClick={() => void drop()} loading={busy}>Выключить</Button>
          ) : (
            <Button size="s" onClick={() => setLoginOpen(true)}>
              <LockIcon />
              Админ
            </Button>
          )}
        </div>
      </header>

      {active ? <div className="admin-strip" /> : null}

      {serverDown ? (
        <div className="offline-strip" role="status" aria-live="polite">
          <b>Нет связи с сервером.</b>
          <span>
            Показаны сохранённые данные{lastSync ? ` на ${formatDateTime(lastSync)}` : ''}.
            Изменения станут доступны после восстановления связи.
          </span>
        </div>
      ) : null}

      <main className="layout">
        <Outlet />
      </main>

      <Modal
        open={loginOpen}
        title="Режим администратора"
        onClose={() => setLoginOpen(false)}
        footer={(
          <>
            <Button onClick={() => setLoginOpen(false)}>Отмена</Button>
            <Button variant="primary" loading={busy} onClick={() => void submitLogin()}>Включить</Button>
          </>
        )}
      >
        <p className="modal__text">
          Введите пароль администратора. Режим действует до выключения или до конца сессии браузера.
        </p>
        <Field label="Пароль" htmlFor="admin-password">
          <PasswordInput
            id="admin-password"
            autoFocus
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void submitLogin();
            }}
          />
        </Field>
      </Modal>
    </div>
  );
}
