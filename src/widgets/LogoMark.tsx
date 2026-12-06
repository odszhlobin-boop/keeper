import { useEffect, useRef } from 'react';
// только SVG-рендерер: полный lottie-web тянет canvas и html — здесь они не нужны
import lottie from 'lottie-web/build/player/lottie_light';
import type { AnimationItem } from 'lottie-web';
import animationData from '../assets/lottie/parsa-logo.json';

/**
 * Кадр, на котором знак «P» дорисован целиком. Дальше в исходной анимации
 * он меняет цвет и гаснет — для логотипа это лишнее, поэтому цикл кончается тут.
 */
const HOLD_FRAME = 110;
/** Пауза на готовом знаке перед следующим проходом, мс. */
const HOLD_MS = 1600;

/**
 * Логотип в шапке: анимация Parsa (dotLottie → JSON) на lottie-web.
 * Играет по кругу: рисует знак, держит его и повторяет. Наведение на название
 * перезапускает рисунок сразу. Без сети: JSON в бандле.
 * При системном «уменьшить движение» — статичный готовый кадр.
 */
export function LogoMark({ size = 44 }: { size?: number }) {
  const holder = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const node = holder.current;
    if (!node) return undefined;

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let animation: AnimationItem | null = null;
    let timer: number | null = null;
    let disposed = false;

    const clearTimer = () => {
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
    };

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
        if (!animation || disposed || reduceMotion) return;
        clearTimer();
        animation.playSegments([0, HOLD_FRAME], true);
      };

      animation.addEventListener('DOMLoaded', () => {
        if (reduceMotion) animation?.goToAndStop(HOLD_FRAME, true);
        else draw();
      });

      // дорисовали — подержали и начали заново
      animation.addEventListener('complete', () => {
        if (disposed || reduceMotion) return;
        animation?.goToAndStop(HOLD_FRAME, true);
        clearTimer();
        timer = window.setTimeout(() => {
          timer = null;
          draw();
        }, HOLD_MS);
      });

      const label = node.closest('.wordmark');
      const replay = () => draw();
      label?.addEventListener('mouseenter', replay);
      label?.addEventListener('focusin', replay);

      return () => {
        disposed = true;
        clearTimer();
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
