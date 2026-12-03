import { useEffect, useRef } from 'react';
// только SVG-рендерер: полный lottie-web тянет canvas и html — здесь они не нужны
import lottie from 'lottie-web/build/player/lottie_light';
import type { AnimationItem } from 'lottie-web';
import animationData from '../assets/lottie/parsa-logo.json';

/**
 * Кадр, на котором знак «P» дорисован целиком. Дальше в исходной анимации
 * он меняет цвет и гаснет — для логотипа это лишнее, поэтому останавливаемся тут.
 */
const HOLD_FRAME = 110;

/**
 * Логотип в шапке: анимация Parsa (dotLottie → JSON) на lottie-web.
 * Рисуется один раз при загрузке и замирает на готовом знаке; повтор —
 * при наведении на название. Без сети: JSON лежит в бандле.
 * При системном «уменьшить движение» сразу показываем готовый кадр.
 */
export function LogoMark({ size = 44 }: { size?: number }) {
  const holder = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const node = holder.current;
    if (!node) return undefined;

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let animation: AnimationItem | null = null;

    try {
      animation = lottie.loadAnimation({
        container: node,
        renderer: 'svg',
        loop: false,
        autoplay: false,
        // JSON приходит из Vite как объект — lottie ждёт AnimationData
        animationData: animationData as unknown as Record<string, unknown>,
        rendererSettings: { preserveAspectRatio: 'xMidYMid meet', progressiveLoad: true },
      });

      const draw = () => {
        if (!animation) return;
        animation.playSegments([0, HOLD_FRAME], true);
      };

      animation.addEventListener('DOMLoaded', () => {
        if (reduceMotion) animation?.goToAndStop(HOLD_FRAME, true);
        else draw();
      });
      animation.addEventListener('complete', () => {
        animation?.goToAndStop(HOLD_FRAME, true);
      });

      const label = node.closest('.wordmark');
      const replay = () => {
        if (!reduceMotion) draw();
      };
      label?.addEventListener('mouseenter', replay);
      label?.addEventListener('focusin', replay);

      return () => {
        label?.removeEventListener('mouseenter', replay);
        label?.removeEventListener('focusin', replay);
        animation?.destroy();
        animation = null;
      };
    } catch (error) {
      console.warn('[logo] анимация не запустилась:', error);
      return undefined;
    }
  }, []);

  return (
    <span
      className="logo-mark"
      ref={holder}
      style={{ width: size, height: size }}
      aria-hidden="true"
    />
  );
}
