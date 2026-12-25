import type { BrowserWindow, Rectangle, WebContents } from 'electron';
import { hidden } from '../desktop/env.ts';
import { markHideButton } from '../ipc/guard.ts';
import { appUrl } from '../origin.ts';
import { gap } from './grid.ts';
import type { Layer } from './layer.ts';
import type { Screen } from './places.ts';

/** Уже поля сетки: виджет не может оказаться под кнопкой, какой бы угол ни занимал. */
const size = { width: 12, height: 64 };

type Area = Pick<Screen, 'id' | 'workArea'>;

/**
 * Полоска у нижнего угла, вплотную к краю экрана: мышь упирается в край, попадать точно не нужно. Обычно справа.
 * Если справа ещё один монитор, а слева нет, то слева.
 */
export function buttonBounds({ id, workArea: area }: Area, screens: readonly Area[]): Rectangle {
  const isBeside = (toRight: boolean) =>
    screens.some(({ id: other, workArea: next }) => {
      const across = next.y < area.y + area.height && area.y < next.y + next.height;
      return other !== id && across && (toRight ? next.x >= area.x + area.width : next.x + next.width <= area.x);
    });
  const onLeft = isBeside(true) && !isBeside(false);
  return {
    ...size,
    x: onLeft ? area.x : area.x + area.width - size.width,
    y: area.y + area.height - size.height - gap,
  };
}

export interface HideButtons {
  /** Кнопка на каждом из `used`. `screens`: все мониторы, от соседей зависит сторона. */
  show: (used: readonly Area[], screens: readonly Area[]) => void;
  windows: () => BrowserWindow[];
  isButton: (sender: WebContents) => boolean;
}

/** Кнопка «Скрыть виджеты»: окно того же слоя, что и виджеты. Остаётся на столе, когда всё остальное спрятано. */
export function createHideButtons(
  createFrame: (bounds: Rectangle, focusable: boolean, url: () => string) => BrowserWindow,
  placeWindow: (window: BrowserWindow, bounds: Rectangle) => void,
  layer: Pick<Layer, 'ready' | 'sink'>,
): HideButtons {
  const buttons = new Map<string, BrowserWindow>();
  const url = appUrl('/widget/hide?transparent=1');

  const open = (id: string, bounds: Rectangle): BrowserWindow => {
    const window = createFrame(bounds, false, () => url);
    markHideButton(window.webContents);
    // Отменённый выход успевает закрыть кнопку: следующая раскладка откроет её заново.
    window.on('closed', () => {
      if (buttons.get(id) === window) buttons.delete(id);
    });
    window.once('ready-to-show', () => {
      if (hidden) return;
      void layer.ready().then(() => {
        if (window.isDestroyed()) return;
        const place = window.getBounds();
        window.showInactive();
        placeWindow(window, place);
        layer.sink();
      });
    });
    void window.loadURL(url).catch(() => undefined);
    return window;
  };

  return {
    windows: () => [...buttons.values()],
    isButton: (sender) => [...buttons.values()].some((window) => window.webContents === sender),
    show(used, screens) {
      for (const [id, window] of buttons) {
        if (used.some((area) => area.id === id)) continue;
        buttons.delete(id);
        window.destroy();
      }
      for (const area of used) {
        const bounds = buttonBounds(area, screens);
        const known = buttons.get(area.id);
        if (known) placeWindow(known, bounds);
        else buttons.set(area.id, open(area.id, bounds));
      }
    },
  };
}
