const TOKEN_KEY = 'keeper_admin_token';
const THEME_KEY = 'keeper_theme';

export function classNames(
  base: string,
  mods: Record<string, boolean | string | undefined> = {},
  extra: Array<string | undefined | false> = [],
): string {
  const out = [base];
  for (const [key, value] of Object.entries(mods)) {
    if (value) out.push(key);
  }
  for (const item of extra) {
    if (item) out.push(item);
  }
  return out.join(' ');
}

export function getAdminToken(): string | null {
  try {
    return sessionStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setAdminToken(token: string | null): void {
  try {
    if (token) sessionStorage.setItem(TOKEN_KEY, token);
    else sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    /* приватный режим */
  }
}

export function getTheme(): 'light' | 'dark' {
  return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
}

/** Приложение работает в светлой теме; тёмные токены сохранены в CSS. */
export const APP_THEME: 'light' | 'dark' = 'light';

export function setTheme(theme: 'light' | 'dark'): void {
  document.documentElement.setAttribute('data-theme', theme);
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    /* приватный режим */
  }
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return '—';
  const [year, month, day] = value.slice(0, 10).split('-');
  if (!year || !month || !day) return value;
  return `${day}.${month}.${year}`;
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const pad = (num: number) => String(num).padStart(2, '0');
  return `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function plural(count: number, forms: [string, string, string]): string {
  const abs = Math.abs(count) % 100;
  const last = abs % 10;
  if (abs > 10 && abs < 20) return forms[2];
  if (last > 1 && last < 5) return forms[1];
  if (last === 1) return forms[0];
  return forms[2];
}

export function daysLabel(days: number | null): string {
  if (days === null) return 'бессрочно';
  if (days < 0) return `просрочен ${Math.abs(days)} ${plural(Math.abs(days), ['день', 'дня', 'дней'])}`;
  return `через ${days} ${plural(days, ['день', 'дня', 'дней'])}`;
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} КБ`;
  return `${bytes} Б`;
}

// ---------------------------------------------------------------- тосты
export type ToastKind = 'success' | 'error' | 'info' | 'warning';
export interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
}

type Listener = (items: ToastItem[]) => void;
let items: ToastItem[] = [];
let sequence = 0;
const listeners = new Set<Listener>();

function emit(): void {
  for (const listener of listeners) listener(items);
}

export function toast(message: string, kind: ToastKind = 'info'): void {
  const item: ToastItem = { id: ++sequence, kind, message };
  items = [...items, item];
  emit();
  window.setTimeout(() => {
    items = items.filter((entry) => entry.id !== item.id);
    emit();
  }, 4000);
}

export function dismissToast(id: number): void {
  items = items.filter((entry) => entry.id !== id);
  emit();
}

export function subscribeToasts(listener: Listener): () => void {
  listeners.add(listener);
  listener(items);
  return () => listeners.delete(listener);
}

