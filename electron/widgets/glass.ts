import { nativeTheme, screen, type Rectangle } from 'electron';
import type { BackgroundState } from '../../src/platform/types.ts';
import { wallpaperPath } from '../ipc/background.ts';
import { appScheme } from '../origin.ts';
import { readWallpaper, versionOf, watchWallpaper, type Wallpaper } from '../wallpaper.ts';

/** Обои для стекла виджетов. С фоном главного окна не связаны: там свой выбор и своё включение. */
let wallpaper: Wallpaper | undefined;
let release: (() => void) | undefined;

/** Файл, который можно отдать странице. Есть, только пока на рабочем столе стоят виджеты. */
export const glassFile = (): string | null => wallpaper?.file ?? null;

/** На мониторах разные обои: что именно под окном, неизвестно. */
export const isMixed = (): boolean => wallpaper?.mixed ?? false;

/** Область, на которую Windows кладёт картинку, относительно угла окна. */
export function glassFor(bounds: Rectangle): BackgroundState | null {
  if (!wallpaper || nativeTheme.prefersReducedTransparency) return null;
  const { file, fit, color } = wallpaper;
  let area = screen.getDisplayMatching(bounds).bounds;
  if (fit === 'span') {
    const all = screen.getAllDisplays().map((display) => display.bounds);
    const x = Math.min(...all.map((one) => one.x));
    const y = Math.min(...all.map((one) => one.y));
    area = {
      x,
      y,
      width: Math.max(...all.map((one) => one.x + one.width)) - x,
      height: Math.max(...all.map((one) => one.y + one.height)) - y,
    };
  }
  return {
    available: true,
    image: file ? `${appScheme}://orbita${wallpaperPath}?v=${versionOf(file)}` : null,
    fit,
    color,
    display: { ...area, x: area.x - bounds.x, y: area.y - bounds.y },
  };
}

/** Читает обои и следит за ними, пока есть хоть один виджет. */
export function useGlass(needed: boolean, onChange: () => void): void {
  if (!needed) {
    release?.();
    release = undefined;
    wallpaper = undefined;
    return;
  }
  if (release) return;
  let released = false;
  const read = () =>
    void readWallpaper().then(
      (next) => {
        if (released) return;
        wallpaper = next;
        onChange();
      },
      () => undefined,
    );
  const watcher = watchWallpaper(read);
  nativeTheme.on('updated', onChange);
  release = () => {
    released = true;
    watcher?.close();
    nativeTheme.off('updated', onChange);
  };
  read();
}
