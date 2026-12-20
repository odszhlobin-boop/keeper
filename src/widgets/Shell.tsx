import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAdmin } from '../app/admin';
import { useGetSummaryQuery } from '../shared/api';
import { Button, Field, Modal, PasswordInput } from '../shared/ui';
import { formatDateTime, toast } from '../shared/lib';
import { useOfflineSync } from '../shared/offline';
import { LogoMark } from './LogoMark';

/** Событие Chrome «можно установить приложение» (ловим в main.tsx до старта React). */
type InstallPromptLike = NonNullable<Window['__keeperInstallPrompt']>;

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
  const [installEvent, setInstallEvent] = useState<InstallPromptLike | null>(
    () => window.__keeperInstallPrompt || null
  );
  const [installHelpOpen, setInstallHelpOpen] = useState(false);
  const [standalone] = useState(() => (
    window.matchMedia('(display-mode: standalone)').matches
    || Boolean((navigator as Navigator & { standalone?: boolean }).standalone)
  ));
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

  // Установка как приложение: событие могло прийти до монтирования React —
  // main.tsx сохраняет его в window.__keeperInstallPrompt
  useEffect(() => {
    const refresh = () => setInstallEvent(window.__keeperInstallPrompt || null);
    window.addEventListener('keeper:installprompt', refresh);
    window.addEventListener('appinstalled', refresh);
    refresh();
    return () => {
      window.removeEventListener('keeper:installprompt', refresh);
      window.removeEventListener('appinstalled', refresh);
    };
  }, []);

  /** Нажать «Установить»: показать системное окно или объяснить, как поставить. */
  const install = async () => {
    if (!installEvent) {
      setInstallHelpOpen(true);
      return;
    }
    try {
      await installEvent.prompt();
      await installEvent.userChoice.catch(() => undefined);
    } finally {
      setInstallEvent(null);
    }
  };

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
          {!standalone ? (
            <Button
              size="s"
              variant={installEvent ? 'primary' : 'secondary'}
              title="Установить KEEPER как приложение"
              onClick={() => void install()}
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

      <Modal
        open={installHelpOpen}
        title="Установить KEEPER как приложение"
        onClose={() => setInstallHelpOpen(false)}
        footer={<Button variant="primary" onClick={() => setInstallHelpOpen(false)}>Понятно</Button>}
      >
        {!window.isSecureContext ? (
          <>
            <p className="modal__text">
              Страница открыта по обычному адресу <span className="mono">{window.location.origin}</span> —
              браузер считает его небезопасным и поэтому не показывает установку PWA.
              Так работают Chrome и Edge: установка и офлайн-режим доступны только на
              <b> https://</b> или на <b>localhost</b>.
            </p>
            <p className="modal__text">Как поставить приложение:</p>
            <ol className="install-steps">
              <li>
                <b>Правильный способ — HTTPS.</b> Поднимите перед KEEPER прокси с сертификатом
                (nginx/Caddy/IIS) и открывайте сайт по <span className="mono">https://…</span> —
                тогда появится обычная кнопка установки и офлайн-режим.
              </li>
              <li>
                <b>Быстро, без сертификата (Chrome/Edge на каждом ПК):</b> откройте
                <span className="mono"> chrome://flags/#unsafely-treat-insecure-origin-as-secure</span>,
                впишите <span className="mono">{window.location.origin}</span>, выберите <b>Enabled</b> и
                перезапустите браузер. После этого кнопка «Установить» заработает.
              </li>
              <li>
                <b>Ярлык-приложение без установки:</b> на рабочем столе создайте ярлык
                <span className="mono"> chrome.exe --app={window.location.origin}</span>
                (или <span className="mono">msedge.exe --app=…</span>) — KEEPER откроется в отдельном
                окне без адресной строки, как приложение.
              </li>
            </ol>
          </>
        ) : (
          <>
            <p className="modal__text">
              Браузер не показал окно установки сам — установите вручную.
            </p>
            <ol className="install-steps">
              <li>
                <b>Chrome / Edge:</b> меню <b>⋮</b> → «Установить приложение» (или иконка установки
                в адресной строке). В некоторых сборках — «Сохранить и поделиться» → «Установить
                приложение».
              </li>
              <li>
                <b>Safari на iPhone/iPad:</b> «Поделиться» → «На экран „Домой“».
              </li>
              <li>
                <b>Firefox</b> установку PWA на компьютере не поддерживает — откройте в Chrome или Edge.
              </li>
            </ol>
          </>
        )}
        <p className="muted" style={{ marginBottom: 0, fontSize: 12 }}>
          Адрес: <span className="mono">{window.location.origin}</span> ·
          защищённое соединение: {window.isSecureContext ? 'да' : 'нет'} ·
          сервис-воркер: {'serviceWorker' in navigator ? 'поддерживается' : 'нет'}
        </p>
      </Modal>
    </div>
  );
}
