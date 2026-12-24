import { useEffect, useMemo, useState } from 'react';
import { useAppBackgroundMode, type BackgroundMode } from '@/app/background/background';
import { useTheme } from '@/app/theme/useTheme';
import { baseColor } from '@/design/theme/theme';
import { widgetClear, type BackgroundState, type WallpaperKind, type WidgetLook } from '@/platform';
import { brightest, clearBacking, openPicture, readLight, type LightMap, type Wallpaper } from './wallpaper';

/** Размер окна в точках: от него зависит, какие обои под ним. */
export function useViewport(): { width: number; height: number } {
  const [size, setSize] = useState({ width: innerWidth, height: innerHeight });
  useEffect(() => {
    const onResize = () => setSize({ width: innerWidth, height: innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return size;
}

export interface CardLook {
  mode: BackgroundMode;
  /** Плотность подложки, проценты. */
  backing: number;
}

/** Фон карточек: выбор для рабочего стола или, по умолчанию, тот же, что у окна «Орбиты». */
export function useLook({ background, opacity, clear }: WidgetLook, desktop: BackgroundState | null, wallpaper: WallpaperKind): CardLook {
  const inApp = useAppBackgroundMode();
  const mode = background === 'app' ? inApp : background;
  const needed = useClearBacking(mode === 'clear' && wallpaper === 'still' ? desktop : null);
  // Обои известны: выбранная плотность не опускается ниже нужной. Неизвестны: решает владелец, а настройки предупреждают.
  const seeThrough = wallpaper === 'still' ? Math.max(needed, clear ?? 0) : (clear ?? widgetClear.safe);
  return { mode, backing: mode === 'solid' ? 100 : mode === 'clear' ? seeThrough : opacity };
}

/** Наименьшая плотность, при которой текст читается на картинке Windows под этим окном. */
function useClearBacking(desktop: BackgroundState | null): number {
  const [{ preset, custom }] = useTheme();
  const base = useMemo(() => baseColor({ preset, custom }), [preset, custom]);
  const view = useViewport();
  const [read, setRead] = useState<{ from: string; map: LightMap; wallpaper: Wallpaper } | null>(null);
  const { image, fit, color } = desktop ?? { image: null, fit: 'fill' as const, color: '' };
  const { x = 0, y = 0, width = 0, height = 0 } = desktop?.display ?? {};
  const key = `${image} ${fit} ${color} ${width} ${height}`;

  useEffect(() => {
    if (!image || width === 0) return;
    const stop = new AbortController();
    const wallpaper = { fit, color, width, height };
    void openPicture(image, stop.signal).then((picture) => {
      const map = picture && readLight(picture, wallpaper);
      if (map) setRead({ from: key, map, wallpaper });
      if (picture) picture.src = '';
    });
    return () => stop.abort();
  }, [key, image, fit, color, width, height]);

  const { width: across, height: down } = view;
  return useMemo(() => {
    // Обои ещё не прочитаны или их не видно: плотность, которой хватает и на белом.
    if (read?.from !== key) return widgetClear.safe;
    return clearBacking(base, brightest(read.map, { x: -x, y: -y, width: across, height: down }, read.wallpaper));
  }, [read, key, base, x, y, across, down]);
}
