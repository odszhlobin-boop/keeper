import {
  createContext, useContext, useEffect, useMemo, useState,
  type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode,
  type SelectHTMLAttributes, type TextareaHTMLAttributes,
} from 'react';
import { classNames, dismissToast, getTheme, plural, setTheme, subscribeToasts, type ToastItem } from './lib';
import type { ToastKind } from './lib';

// ---------------------------------------------------------------- Button
type ButtonVariant = 'primary' | 'ghost' | 'danger' | 'subtle';
type ButtonSize = 's' | 'm';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  fullWidth?: boolean;
}

export function Button({
  variant = 'ghost', size = 'm', loading = false, fullWidth = false,
  className, children, disabled, ...rest
}: ButtonProps) {
  return (
    <button
      type="button"
      className={classNames(
        'btn',
        {},
        [`btn--${variant}`, `btn--${size}`, fullWidth ? 'btn--full' : undefined, className],
      )}
      aria-busy={loading || undefined}
      disabled={disabled || loading}
      {...rest}
    >
      {loading ? <span className="btn__spinner" aria-hidden /> : null}
      {children}
    </button>
  );
}

// ---------------------------------------------------------------- поля
interface FieldProps {
  label: string;
  htmlFor?: string;
  hint?: string;
  error?: string | null;
  children: ReactNode;
}

export function Field({ label, htmlFor, hint, error, children }: FieldProps) {
  return (
    <div className="field">
      <label className="field__label" htmlFor={htmlFor}>{label}</label>
      {children}
      {hint && !error ? <div className="field__hint">{hint}</div> : null}
      {error ? <div className="field__error" role="alert">{error}</div> : null}
    </div>
  );
}

export function Input({ className, invalid, ...rest }: InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }) {
  return <input className={classNames('input', { 'input--invalid': Boolean(invalid) }, [className])} {...rest} />;
}

export function Textarea({ className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={classNames('input', {}, ['textarea', className])} {...rest} />;
}

export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select className={classNames('input', {}, ['select', className])} {...rest}>{children}</select>;
}

export function PasswordInput(props: InputHTMLAttributes<HTMLInputElement>) {
  return <Input type="password" autoComplete="current-password" {...props} />;
}

// ---------------------------------------------------------------- мелкие элементы
export function Chip({ children, active, onClick, title }: {
  children: ReactNode; active?: boolean; onClick?: () => void; title?: string;
}) {
  if (!onClick) return <span className="chip chip--static" title={title}>{children}</span>;
  return (
    <button type="button" className={classNames('chip', { 'chip--active': Boolean(active) })} onClick={onClick} title={title}>
      {children}
    </button>
  );
}

export function Badge({ children }: { children: ReactNode }) {
  return <span className="badge">{children}</span>;
}

type Tone = 'ok' | 'warn' | 'danger' | 'info' | 'muted';

/** Состояние документа по сроку действия. */
const VALIDITY_TONE: Record<string, Tone> = {
  active: 'ok',
  expiring: 'warn',
  expired: 'danger',
  perpetual: 'muted',
  cancelled: 'muted',
};

export function ValidityStamp({ state, label, compact }: {
  state: string;
  label: string;
  compact?: boolean;
}) {
  const tone = VALIDITY_TONE[state] || 'muted';
  return (
    <span
      className={classNames('stamp', { [`stamp--${tone}`]: true, 'stamp--compact': Boolean(compact) })}
      title={`Срок действия: ${label}`}
    >
      {label}
    </span>
  );
}

/** Сколько осталось или насколько просрочен срок действия. */
export function ValidityDays({ state, days }: { state: string; days: number | null }) {
  if (state === 'perpetual') return <span className="due due--none">без ограничения</span>;
  if (state === 'cancelled') return <span className="due due--none">снят с действия</span>;
  if (days === null) return null;
  if (days < 0) {
    return <span className="due due--overdue">просрочен {Math.abs(days)} дн.</span>;
  }
  if (days === 0) return <span className="due due--overdue">истекает сегодня</span>;
  if (days <= 30) return <span className="due due--soon">осталось {days} дн.</span>;
  return <span className="due due--ok">осталось {days} дн.</span>;
}

export function EmptyState({ title, description, action }: {
  title: string; description?: string; action?: ReactNode;
}) {
  return (
    <div className="empty">
      <div className="empty__art" aria-hidden />
      <div className="empty__title">{title}</div>
      {description ? <div className="empty__text">{description}</div> : null}
      {action}
    </div>
  );
}

export function SkeletonRows({ rows = 6, columns = 5 }: { rows?: number; columns?: number }) {
  return (
    <div className="skeleton-wrap" aria-busy="true" aria-live="polite">
      {Array.from({ length: rows }).map((_, rowIndex) => (
        <div className="skeleton-row" key={rowIndex}>
          {Array.from({ length: columns }).map((__, columnIndex) => (
            <span className="skeleton" key={columnIndex} />
          ))}
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- модалка
interface ModalProps {
  open: boolean;
  title: string;
  onClose: () => void;
  footer?: ReactNode;
  children: ReactNode;
  wide?: boolean;
}

export function Modal({ open, title, onClose, footer, children, wide }: ModalProps) {
  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="modal-overlay" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <div className={classNames('modal', { 'modal--wide': Boolean(wide) })} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal__head">
          <h2 className="modal__title">{title}</h2>
          <button type="button" className="iconbtn" onClick={onClose} aria-label="Закрыть">
            ×
          </button>
        </div>
        <div className="modal__body">{children}</div>
        {footer ? <div className="modal__foot">{footer}</div> : null}
      </div>
    </div>
  );
}

interface ConfirmOptions {
  title: string;
  description?: string;
  confirmLabel?: string;
  danger?: boolean;
  requireText?: string;
}

interface ConfirmState extends ConfirmOptions {
  resolve: (value: boolean) => void;
}

const ConfirmContext = createContext<((options: ConfirmOptions) => Promise<boolean>) | null>(null);

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<ConfirmState | null>(null);
  const [typed, setTyped] = useState('');

  const confirm = useMemo(() => (options: ConfirmOptions) => new Promise<boolean>((resolve) => {
    setTyped('');
    setState({ ...options, resolve });
  }), []);

  const close = (value: boolean) => {
    state?.resolve(value);
    setState(null);
  };

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <Modal
        open={Boolean(state)}
        title={state?.title || ''}
        onClose={() => close(false)}
        footer={(
          <>
            <Button onClick={() => close(false)}>Отмена</Button>
            <Button
              variant={state?.danger ? 'danger' : 'primary'}
              onClick={() => close(true)}
              disabled={Boolean(state?.requireText) && typed !== state?.requireText}
            >
              {state?.confirmLabel || 'Подтвердить'}
            </Button>
          </>
        )}
      >
        {state?.description ? <p className="modal__text">{state.description}</p> : null}
        {state?.requireText ? (
          <Field label={`Введите «${state.requireText}» для подтверждения`}>
            <Input value={typed} onChange={(event) => setTyped(event.target.value)} autoFocus />
          </Field>
        ) : null}
      </Modal>
    </ConfirmContext.Provider>
  );
}

export function useConfirm() {
  const confirm = useContext(ConfirmContext);
  if (!confirm) throw new Error('useConfirm вне ConfirmProvider');
  return confirm;
}

// ---------------------------------------------------------------- табы, пагинация, тосты
export function Tabs<T extends string>({ value, onChange, items }: {
  value: T; onChange: (value: T) => void; items: Array<{ value: T; label: string; count?: number }>;
}) {
  return (
    <div className="tabs" role="tablist">
      {items.map((item) => (
        <button
          key={item.value}
          type="button"
          role="tab"
          aria-selected={value === item.value}
          className={classNames('tab', { 'tab--active': value === item.value })}
          onClick={() => onChange(item.value)}
        >
          {item.label}
          {item.count !== undefined ? <span className="tab__count">{item.count}</span> : null}
        </button>
      ))}
    </div>
  );
}

export function Pagination({ page, limit, total, onChange }: {
  page: number; limit: number; total: number; onChange: (page: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / limit));
  const from = total === 0 ? 0 : (page - 1) * limit + 1;
  const to = Math.min(total, page * limit);

  const numbers: number[] = [];
  for (let index = Math.max(1, page - 2); index <= Math.min(pages, page + 2); index += 1) {
    numbers.push(index);
  }

  return (
    <div className="pager">
      <span className="pager__info">
        {from}–{to} из {total} {plural(total, ['документа', 'документов', 'документов'])}
      </span>
      <div className="pager__buttons">
        <Button size="s" onClick={() => onChange(page - 1)} disabled={page <= 1}>‹</Button>
        {numbers.map((number) => (
          <Button
            key={number}
            size="s"
            variant={number === page ? 'primary' : 'ghost'}
            onClick={() => onChange(number)}
          >
            {number}
          </Button>
        ))}
        <Button size="s" onClick={() => onChange(page + 1)} disabled={page >= pages}>›</Button>
      </div>
    </div>
  );
}

const TOAST_TONE: Record<ToastKind, string> = {
  success: 'toast--ok',
  error: 'toast--danger',
  warning: 'toast--warn',
  info: 'toast--info',
};

export function Toaster() {
  const [items, setItems] = useState<ToastItem[]>([]);
  useEffect(() => subscribeToasts(setItems) as unknown as () => void, []);

  return (
    <div className="toast-stack" aria-live="polite">
      {items.map((item) => (
        <div key={item.id} className={classNames('toast', { [TOAST_TONE[item.kind]]: true })} role="status">
          <span>{item.message}</span>
          <button type="button" className="iconbtn" onClick={() => dismissToast(item.id)} aria-label="Закрыть">×</button>
        </div>
      ))}
    </div>
  );
}

export function ThemeToggle() {
  const [theme, setThemeState] = useState<'light' | 'dark'>(() => getTheme());
  return (
    <button
      type="button"
      className="iconbtn iconbtn--lg"
      title={theme === 'light' ? 'Тёмная тема' : 'Светлая тема'}
      aria-label={theme === 'light' ? 'Включить тёмную тему' : 'Включить светлую тему'}
      onClick={() => {
        const next = theme === 'light' ? 'dark' : 'light';
        setTheme(next);
        setThemeState(next);
      }}
    >
      {theme === 'light' ? '☾' : '☀'}
    </button>
  );
}
