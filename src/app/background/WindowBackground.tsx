import { useEffect, useRef } from 'react';
import { Backdrop } from '@/design';
import type { BackgroundState } from '@/platform';
import { reportBrokenImage, useBackground } from './background';
import { placeImage } from './placeImage';
import styles from './WindowBackground.module.css';

/** Размытая картинка рисуется мелко и растягивается: на вид то же, а памяти в десятки раз меньше. */
const blurScale = 1 / 6;
const blurRadius = 5;

/** Фон окна: свечение темы или обои рабочего стола под слоем цвета темы. */
export function WindowBackground() {
  const { active, desktop } = useBackground();
  if (active === 'solid' || !desktop) return <Backdrop />;
  return (
    <div className={styles.background} aria-hidden>
      <Wallpaper {...desktop} blurred={active === 'glass'} />
      <div className={styles.scrim} />
    </div>
  );
}

function Wallpaper({ image, fit, color, display, blurred }: BackgroundState & { blurred: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { width, height } = display;

  useEffect(() => {
    if (!image) return;
    let ignore = false;
    const picture = new Image();
    const target = canvas.current;
    picture.src = image;
    picture.decode().then(
      () => {
        const context = target?.getContext('2d');
        if (ignore || !target || !context) return;
        const scale = blurred ? blurScale : devicePixelRatio;
        target.width = Math.round(width * scale);
        target.height = Math.round(height * scale);
        context.scale(scale, scale);
        const places = placeImage(fit, picture, { width, height }, devicePixelRatio);
        const draw = () => {
          for (const { x, y, width: w, height: h } of places) context.drawImage(picture, x, y, w, h);
        };
        draw();
        if (blurred) {
          // Поверх резкой: у самого края размытие прозрачно, и без неё там просвечивал бы фон.
          context.filter = `blur(${blurRadius}px) saturate(1.25)`;
          draw();
        }
      },
      () => {
        if (!ignore) reportBrokenImage();
      },
    );
    return () => {
      ignore = true;
      picture.src = '';
      // Память канвы лежит в видеопамяти и иначе ждала бы сборщика мусора.
      if (target) target.width = target.height = 0;
    };
  }, [image, fit, width, height, blurred]);

  return (
    <div
      className={styles.wallpaper}
      style={{ width, height, background: color, transform: `translate(${display.x}px, ${display.y}px)` }}
    >
      {image && <canvas ref={canvas} />}
    </div>
  );
}
