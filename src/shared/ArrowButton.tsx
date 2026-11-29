import type React from 'react';
import { classNames } from '../shared/lib';

interface ArrowButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  text: string;
  size?: 's' | 'm';
}

/** Стрелка вправо: рисуем сами, без иконочных библиотек. */
function ArrowIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M2.5 8h10.5M9 3.5 13.5 8 9 12.5"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Кнопка «Открыть» с подъезжающей стрелкой: при наведении заливка уезжает
 * слева и показывает стрелку, подпись уходит вправо.
 * Ширину держит невидимая копия подписи, поэтому кнопка не «прыгает».
 */
export function ArrowButton({ text, size = 'm', className, ...props }: ArrowButtonProps) {
  return (
    <button
      type="button"
      {...props}
      className={classNames('arrow-btn', { 'arrow-btn--s': size === 's' }, [className])}
    >
      <span className="arrow-btn__overlay" aria-hidden="true">
        <ArrowIcon />
      </span>
      <span className="arrow-btn__label">{text}</span>
      <span className="arrow-btn__ghost" aria-hidden="true">{text}</span>
    </button>
  );
}
