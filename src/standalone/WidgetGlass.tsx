import { useEffect, useRef } from 'react';
import { placeImage } from '@/app/background/placeImage';
import type { BackgroundState } from '@/platform';
import styles from './StandaloneWidget.module.css';

/** Размытая картинка рисуется мелко и растягивается: на вид то же, а памяти в десятки раз меньше. */
const scale = 1 / 6;
const blur = 5;

/** Стекло: размытые обои ровно под окном. Углы вокруг карточки остаются прозрачными. */
export function WidgetGlass({ image, fit, color, display }: BackgroundState) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { width, height } = display;

  useEffect(() => {
    const target = canvas.current;
    if (!image || !target) return;
    let ignore = false;
    const picture = new Image();
    picture.src = image;
    picture.decode().then(
      () => {
        const context = target.getContext('2d');
        if (ignore || !context) return;
        target.width = Math.round(width * scale);
        target.height = Math.round(height * scale);
        context.scale(scale, scale);
        const places = placeImage(fit, picture, { width, height }, devicePixelRatio);
        const draw = () => {
          for (const { x, y, width: w, height: h } of places) context.drawImage(picture, x, y, w, h);
        };
        draw();
        // Поверх резкой: у самого края размытие прозрачно.
        context.filter = `blur(${blur}px) saturate(1.25)`;
        draw();
      },
      // Картинка не открылась: под подложкой видны сами обои, без размытия.
      () => undefined,
    );
    return () => {
      ignore = true;
      picture.src = '';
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
