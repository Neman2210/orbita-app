import { useEffect, useRef } from 'react';
import type { BackgroundState } from '@/platform';
import { useViewport } from './useLook';
import { drawBlurred, drawSharp, openPicture } from './wallpaper';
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

/** Сколько держать открытую картинку: пока окно тащат, она нужна на каждом шаге. */
const keepFor = 3_000;

/** «Прозрачный»: резкие обои, только кусок под окном. Рисуются, а не просвечивают: под виджетом может лежать страница «Сегодня». */
export function WidgetClear({ image, fit, color, display }: BackgroundState) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const opened = useRef<{ url: string; picture: HTMLImageElement } | null>(null);
  const view = useViewport();
  const { x, y, width, height } = display;

  useEffect(() => {
    const target = canvas.current;
    if (!image || !target) return;
    const stop = new AbortController();
    const draw = async () => {
      const known = opened.current?.url === image ? opened.current.picture : await openPicture(image, stop.signal);
      if (!known || stop.signal.aborted) return;
      opened.current = { url: image, picture: known };
      drawSharp(target, known, { fit, color, width, height }, { x: -x, y: -y, ...view });
    };
    void draw();
    const release = setTimeout(() => (opened.current = null), keepFor);
    return () => {
      // Прерывание закрыло бы и картинку, которую держим для следующего шага.
      if (!opened.current) stop.abort();
      clearTimeout(release);
    };
  }, [image, fit, color, width, height, x, y, view]);

  return (
    <div className={styles.glass} aria-hidden style={{ background: color }}>
      {image && <canvas ref={canvas} />}
    </div>
  );
}
