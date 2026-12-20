import React from 'react';
import { createRoot } from 'react-dom/client';
import { Provider } from 'react-redux';
import { BrowserRouter } from 'react-router-dom';
import { store } from './app/store';
import { AdminProvider } from './app/admin';
import { App } from './app/App';
import './assets/fonts/fonts.css';
import './shared/styles.css';
import './shared/hybrid.css';
import './shared/fluent.css';

// Приложение должно открываться и без сервера: оболочку, данные и открытые
// файлы держит сервис-воркер (public/sw.js).
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker
      .register(`${import.meta.env.BASE_URL}sw.js`)
      .then((registration) => {
        // Проверяем обновление воркера при каждом запуске: иначе браузер месяцами
        // держит старую оболочку, и исправления в интерфейсе «не появляются».
        void registration.update();
      })
      .catch((error) => console.warn('[sw] регистрация не удалась:', error));
  });
}

// Chrome/Edge присылают beforeinstallprompt один раз, иногда ещё до того, как
// React успел подписаться. Ловим событие сразу при загрузке модуля.
interface InstallPromptLike extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}
declare global {
  interface Window {
    __keeperInstallPrompt?: InstallPromptLike | null;
  }
}
window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  window.__keeperInstallPrompt = event as InstallPromptLike;
  window.dispatchEvent(new Event('keeper:installprompt'));
});
window.addEventListener('appinstalled', () => {
  window.__keeperInstallPrompt = null;
  window.dispatchEvent(new Event('keeper:installprompt'));
});

const container = document.getElementById('root');
if (!container) throw new Error('Не найден контейнер #root');

createRoot(container).render(
  <React.StrictMode>
    <Provider store={store}>
      <BrowserRouter basename={import.meta.env.BASE_URL}>
        <AdminProvider>
          <App />
        </AdminProvider>
      </BrowserRouter>
    </Provider>
  </React.StrictMode>,
);
