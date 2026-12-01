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
