import { useEffect, useRef } from 'react';
import type { BackgroundState } from '@/platform';
import { drawBlurred, openPicture } from './wallpaper';
import styles from './StandaloneWidget.module.css';

/** Стекло: размытые обои ровно под окном. Углы вокруг карточки остаются прозрачными. */
export function WidgetGlass({ image, fit, color, display }: BackgroundState) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { width, height } = display;

  useEffect(() => {
    const target = canvas.current;
    if (!image || !target) return;
    const stop = new AbortController();
    void openPicture(image, stop.signal).then((picture) => {
      if (!picture) return;
      drawBlurred(target, picture, { fit, color, width, height });
      picture.src = '';
    });
    return () => {
      stop.abort();
      target.width = target.height = 0;
    };
  }, [image, fit, color, width, height]);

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
