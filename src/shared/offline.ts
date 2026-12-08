/**
 * Офлайн-копия для PWA.
 *
 * Сервис-воркер кэширует ответы API по мере обращения. Эта функция заранее
 * проходит по реестру и карточкам, чтобы без сети были видны все документы
 * (файлы — только те, что открывали).
 */

import { useCallback, useEffect, useState } from 'react';

const LAST_SYNC_KEY = 'keeper:lastSync';

/** Когда последний раз успешно получены данные с сервера. */
export function getLastSync(): string | null {
  try {
    return window.localStorage.getItem(LAST_SYNC_KEY);
  } catch {
    return null;
  }
}

function markSync(moment = new Date()): void {
  try {
    window.localStorage.setItem(LAST_SYNC_KEY, moment.toISOString());
  } catch {
    /* приватный режим — просто не запоминаем */
  }
  try {
    window.dispatchEvent(new Event('keeper:lastsync'));
  } catch {
    /* не критично */
  }
}

/** Отметка «данные получены» — вызывается на каждый успешный ответ API. */
export function touchLastSync(): void {
  markSync();
}

/** Попросить браузер не вытеснять кэш. */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (!navigator.storage?.persist) return false;
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

/** Сколько занято и сколько доступно (для экрана настроек). */
export async function getStorageInfo(): Promise<{ usage: number; quota: number } | null> {
  try {
    if (!navigator.storage?.estimate) return null;
    const estimate = await navigator.storage.estimate();
    return { usage: estimate.usage || 0, quota: estimate.quota || 0 };
  } catch {
    return null;
  }
}

function apiBase(): string {
  return `${import.meta.env.BASE_URL.replace(/\/$/, '')}/api/v1`;
}

async function getJson(path: string): Promise<unknown> {
  const response = await fetch(`${apiBase()}${path}`, { cache: 'no-store' });
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  return response.json();
}

/**
 * Прогружает реестр и все карточки через сеть: сервис-воркер складывает
 * ответы в кэш, после чего они доступны без связи.
 */
export async function syncOfflineData(
  onProgress?: (done: number, total: number) => void,
): Promise<{ documents: number; failed: number }> {
  await requestPersistentStorage();

  // справочники и сводка — без них не отрисуется боковая панель
  await getJson('/reference/bundle');
  await getJson('/stats/summary');

  // список документами страницами по 50 — ровно те URL, что запрашивает реестр
  const ids: number[] = [];
  for (let page = 1; page <= 1000; page += 1) {
    const rows = (await getJson(`/documents?_page=${page}&_limit=50`)) as Array<{ id: number }>;
    for (const row of rows) ids.push(row.id);
    if (rows.length < 50) break;
  }

  let done = 0;
  let failed = 0;
  onProgress?.(0, ids.length);

  // по 4 карточки параллельно: быстрее, но не заваливаем сервер
  const queue = ids.slice();
  const worker = async () => {
    for (;;) {
      const id = queue.shift();
      if (id === undefined) return;
      try {
        await getJson(`/documents/${id}`);
        try {
          await getJson(`/documents/${id}/files`);
        } catch {
          /* список файлов не критичен */
        }
      } catch {
        failed += 1;
      }
      done += 1;
      onProgress?.(done, ids.length);
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);

  markSync();
  return { documents: ids.length, failed };
}

/** Состояние офлайн-копии и запуск обновления — общий для шапки и настроек. */
export function useOfflineSync() {
  const [lastSync, setLastSync] = useState<string | null>(() => getLastSync());
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);

  useEffect(() => {
    const refresh = () => setLastSync(getLastSync());
    window.addEventListener('keeper:lastsync', refresh);
    return () => window.removeEventListener('keeper:lastsync', refresh);
  }, []);

  const sync = useCallback(async () => {
    if (progress) return null;
    setProgress({ done: 0, total: 0 });
    try {
      const result = await syncOfflineData((done, total) => setProgress({ done, total }));
      setLastSync(getLastSync());
      return result;
    } finally {
      setProgress(null);
    }
  }, [progress]);

  return { lastSync, progress, sync };
}