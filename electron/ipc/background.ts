import { nativeTheme, screen, type BrowserWindow } from 'electron';
import { backgroundEvent } from '../shared/bridge.ts';
import type { BackgroundState } from '../../src/platform/types.ts';
import { appScheme } from '../origin.ts';
import { readWallpaper, versionOf, watchWallpaper, type Wallpaper } from '../wallpaper.ts';
import { handle } from './guard.ts';

/** Адрес картинки для страницы. Путь к файлу в интерфейс не попадает. */
export const wallpaperPath = '/__wallpaper';

/** Есть только пока включён фон с обоями: от него зависят и картинка, и сообщения о движении окна. */
let wallpaper: Wallpaper | undefined;
let stopWatching: (() => void) | undefined;
/** Какое включение сейчас главное: чтение обоев могло закончиться уже после выключения. */
let session = 0;

/** Файл, который разрешено отдать странице. Есть только после того, как она включила такой фон. */
export const wallpaperFile = (): string | null => wallpaper?.file ?? null;

function stateFor(window: BrowserWindow, current: Wallpaper): BackgroundState {
  const content = window.getContentBounds();
  const displays = screen.getAllDisplays().map(({ bounds }) => bounds);
  const left = Math.min(...displays.map(({ x }) => x));
  const top = Math.min(...displays.map(({ y }) => y));
  const display =
    current.fit === 'span'
      ? {
          x: left,
          y: top,
          width: Math.max(...displays.map(({ x, width }) => x + width)) - left,
          height: Math.max(...displays.map(({ y, height }) => y + height)) - top,
        }
      : screen.getDisplayMatching(content).bounds;
  return {
    // Переключатель Windows «Эффекты прозрачности».
    available: !nativeTheme.prefersReducedTransparency,
    image: current.file ? `${appScheme}://orbita${wallpaperPath}?v=${versionOf(current.file)}` : null,
    fit: current.fit,
    color: current.color,
    display: { x: display.x - content.x, y: display.y - content.y, width: display.width, height: display.height },
  };
}

export function registerBackground(getWindow: () => BrowserWindow | null): void {
  const push = () => {
    const window = getWindow();
    if (window && wallpaper) window.webContents.send(backgroundEvent, stateFor(window, wallpaper));
  };
  const watch = (id: number) => {
    const watcher = watchWallpaper(() => {
      void readWallpaper().then((next) => {
        if (id !== session) return;
        wallpaper = next;
        push();
      });
    });
    nativeTheme.on('updated', push);
    screen.on('display-metrics-changed', push);
    return () => {
      watcher?.close();
      nativeTheme.off('updated', push);
      screen.off('display-metrics-changed', push);
    };
  };

  const release = () => {
    session += 1;
    wallpaper = undefined;
    stopWatching?.();
    stopWatching = undefined;
  };

  handle('background:get', [], async () => {
    const window = getWindow();
    if (!window) throw new Error('Главного окна нет');
    release();
    const id = session;
    const current = await readWallpaper();
    if (id === session) {
      wallpaper = current;
      stopWatching = watch(id);
    }
    return stateFor(window, current);
  });
  handle('background:release', [], release);
}

/** Картинка неподвижна относительно рабочего стола, поэтому страница узнаёт о каждом сдвиге окна. */
export function trackWindow(window: BrowserWindow): void {
  const push = () => {
    if (wallpaper) window.webContents.send(backgroundEvent, stateFor(window, wallpaper));
  };
  window.on('move', push);
  window.on('resize', push);
}
