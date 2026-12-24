import { placeImage } from '@/app/background/placeImage';
import type { BackgroundState } from '@/platform';

/** Размытая картинка рисуется мелко и растягивается: на вид то же, а памяти в десятки раз меньше. */
const scale = 1 / 6;
const blur = 5;

/** Рисует размытые обои всего экрана. `false`: картинка не открылась или стала не нужна. */
export async function drawGlass(
  target: HTMLCanvasElement,
  image: string,
  { fit, display: { width, height } }: Pick<BackgroundState, 'fit' | 'display'>,
  signal: AbortSignal,
): Promise<boolean> {
  const picture = new Image();
  signal.addEventListener('abort', () => (picture.src = ''));
  picture.src = image;
  await picture.decode().catch(() => undefined);
  const context = target.getContext('2d');
  if (signal.aborted || !context || picture.naturalWidth === 0) return false;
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
  return true;
}
