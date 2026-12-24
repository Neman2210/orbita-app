import { useEffect, useRef } from 'react';
import type { BackgroundState } from '@/platform';
import styles from './StandaloneWidget.module.css';
import { drawGlass } from './wallpaper';

/** Стекло: размытые обои ровно под окном. Углы вокруг карточки остаются прозрачными. */
export function WidgetGlass({ image, fit, color, display }: BackgroundState) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { width, height } = display;

  useEffect(() => {
    const target = canvas.current;
    if (!image || !target) return;
    const stop = new AbortController();
    // Картинка не открылась: под подложкой видны сами обои, без размытия.
    void drawGlass(target, image, { fit, display: { x: 0, y: 0, width, height } }, stop.signal);
    return () => {
      stop.abort();
      target.width = target.height = 0;
    };
  }, [image, fit, width, height]);

  return (
    <div className={styles.glass} aria-hidden>
      <div
        style={{
          width,
          height,
          background: image ? undefined : color,
          transform: `translate(${display.x}px, ${display.y}px)`,
        }}
      >
        {image && <canvas ref={canvas} />}
      </div>
    </div>
  );
}
