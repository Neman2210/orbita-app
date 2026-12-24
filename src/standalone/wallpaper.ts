import { placeImage } from '@/app/background/placeImage';
import { compositeRgb, contrastRatio, toRgb, type Oklch } from '@/design/theme/color';
import { themeColors } from '@/design/theme/theme';
import { widgetOpacity, type BackgroundState } from '@/platform';

type Rgb = Parameters<typeof compositeRgb>[1];
type Rect = { x: number; y: number; width: number; height: number };
export type Wallpaper = Pick<BackgroundState, 'fit' | 'color'> & { width: number; height: number };

/** Размытая картинка рисуется мелко и растягивается: на вид то же, а памяти в десятки раз меньше. */
const scale = 1 / 6;
const blur = 5;

/** `null`: картинка не открылась или стала не нужна. Тогда под подложкой видны сами обои. */
export async function openPicture(url: string, signal: AbortSignal): Promise<HTMLImageElement | null> {
  const picture = new Image();
  signal.addEventListener('abort', () => (picture.src = ''));
  picture.src = url;
  await picture.decode().catch(() => undefined);
  return signal.aborted || picture.naturalWidth === 0 ? null : picture;
}

function paint(context: CanvasRenderingContext2D, picture: HTMLImageElement, { fit, width, height }: Wallpaper): void {
  for (const { x, y, width: w, height: h } of placeImage(fit, picture, { width, height }, devicePixelRatio)) context.drawImage(picture, x, y, w, h);
}

/** Размытые обои всего экрана. */
export function drawBlurred(target: HTMLCanvasElement, picture: HTMLImageElement, wallpaper: Wallpaper): void {
  target.width = Math.round(wallpaper.width * scale);
  target.height = Math.round(wallpaper.height * scale);
  const context = target.getContext('2d');
  if (!context) return;
  context.scale(scale, scale);
  paint(context, picture, wallpaper);
  // Поверх резкой: у самого края размытие прозрачно.
  context.filter = `blur(${blur}px) saturate(1.25)`;
  paint(context, picture, wallpaper);
}

/** Резкие обои, только кусок под окном: целый экран занял бы у каждого виджета десятки мегабайт. */
export function drawSharp(target: HTMLCanvasElement, picture: HTMLImageElement, wallpaper: Wallpaper, view: Rect): void {
  target.width = Math.round(view.width * devicePixelRatio);
  target.height = Math.round(view.height * devicePixelRatio);
  const context = target.getContext('2d');
  if (!context) return;
  context.scale(devicePixelRatio, devicePixelRatio);
  context.translate(-view.x, -view.y);
  paint(context, picture, wallpaper);
}

/** Уменьшенные обои: по ним видно, насколько светлое место под окном. */
export interface LightMap {
  columns: number;
  rows: number;
  pixels: Uint8ClampedArray;
}

/** Точка карты это примерно 12 пикселей экрана: мельче на чтение текста не влияет. */
const point = 12;

export function readLight(picture: HTMLImageElement, wallpaper: Wallpaper): LightMap | null {
  const canvas = document.createElement('canvas');
  const columns = (canvas.width = Math.max(1, Math.round(wallpaper.width / point)));
  const rows = (canvas.height = Math.max(1, Math.round(wallpaper.height / point)));
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return null;
  context.fillStyle = wallpaper.color;
  context.fillRect(0, 0, columns, rows);
  context.scale(columns / wallpaper.width, rows / wallpaper.height);
  context.imageSmoothingQuality = 'high';
  paint(context, picture, wallpaper);
  return { columns, rows, pixels: context.getImageData(0, 0, columns, rows).data };
}

const white: Rgb = [1, 1, 1];
const light = ([r, g, b]: Rgb) => 0.2126 * r ** 2.2 + 0.7152 * g ** 2.2 + 0.0722 * b ** 2.2;

/** Самая светлая точка обоев под окном. */
export function brightest({ columns, rows, pixels }: LightMap, view: Rect, wallpaper: Wallpaper): Rgb {
  const at = (value: number, whole: number, count: number) => Math.max(0, Math.min(count, (value / whole) * count));
  const [left, right] = [Math.floor(at(view.x, wallpaper.width, columns)), Math.ceil(at(view.x + view.width, wallpaper.width, columns))];
  const [top, bottom] = [Math.floor(at(view.y, wallpaper.height, rows)), Math.ceil(at(view.y + view.height, wallpaper.height, rows))];
  let found: Rgb | null = null;
  for (let row = top; row < bottom; row++) {
    for (let column = left; column < right; column++) {
      const start = (row * columns + column) * 4;
      const color: Rgb = [(pixels[start] ?? 0) / 255, (pixels[start + 1] ?? 0) / 255, (pixels[start + 2] ?? 0) / 255];
      if (!found || light(color) > light(found)) found = color;
    }
  }
  return found ?? white;
}

const fills = ['card-top', 'card-bottom', 'tinted-bottom', 'vivid-top'] as const;
const texts = ['text', 'text-2', 'text-3', 'accent'] as const;
/** Меньше этого карточка теряет цвет темы и границы. */
const thinnest = 18;
/** Запас на строку под курсором и цветные пометки. */
const spare = 5;

/**
 * Подложка «Прозрачного» фона, проценты: самая тонкая, при которой весь текст ещё 4.5:1 к этой точке обоев.
 * На тёмных обоях карточка почти прозрачная, на белых плотность та же, что наименьшая у «Стекла».
 */
export function clearBacking(base: Oklch, under: Rgb): number {
  const colors = themeColors(base);
  const reads = (percent: number) => {
    const backing = compositeRgb({ ...colors.bg, alpha: percent / 100 }, under);
    return fills.every((fill) => {
      const card = compositeRgb(colors[fill], backing);
      return texts.every((text) => contrastRatio(toRgb(colors[text]), card) >= 4.5);
    });
  };
  let percent = thinnest;
  while (percent < widgetOpacity.min - spare && !reads(percent)) percent++;
  return percent === thinnest ? percent : percent + spare;
}
