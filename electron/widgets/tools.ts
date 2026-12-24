import { screen, type BrowserWindow, type Rectangle, type WebContents } from 'electron';
import type { WidgetShift } from '../../src/platform/types.ts';
import { hidden } from '../desktop/env.ts';
import { appUrl } from '../origin.ts';

const size = { width: 620, height: 72 };
const margin = 14;

interface Panel {
  window: BrowserWindow;
  /** Монитор, на котором она стоит. */
  screen: string;
  /** Место, куда её отодвинули, от угла рабочей области. `null`: снизу по центру. */
  moved: { x: number; y: number } | null;
  start: Rectangle | null;
}

export interface EditTools {
  /** Панель на каждом из этих мониторов. Пустой список: правка кончилась, убрать всё. */
  show: (screens: readonly { id: string; workArea: Rectangle }[], active: string | null) => void;
  /** Панели выше всего остального. Нужно после каждого окна, которое поднялось. */
  raise: () => void;
  /** Тень места, куда встанет виджет. `null`: убрать. `under`: окно, которое тащат, оно остаётся выше тени. */
  shadow: (bounds: Rectangle | null, under?: BrowserWindow) => void;
  isPanel: (sender: WebContents) => boolean;
  drag: (sender: WebContents, by: WidgetShift, done: boolean) => void;
  panels: () => BrowserWindow[];
}

/** Панель «Готово» и тень будущего места: окна, которые живут только во время правки. */
export function createEditTools(
  createFrame: (bounds: Rectangle, focusable: boolean, url: () => string) => BrowserWindow,
  placeWindow: (window: BrowserWindow, bounds: Rectangle) => void,
): EditTools {
  const panels = new Map<string, Panel>();
  let shade: BrowserWindow | null = null;
  let areas = new Map<string, Rectangle>();

  const boundsOf = ({ moved }: Panel, area: Rectangle): Rectangle => {
    const width = Math.min(size.width, area.width - 2 * margin);
    const { height } = size;
    const clamp = (value: number, max: number) => Math.max(0, Math.min(value, max));
    return {
      x: area.x + clamp(moved?.x ?? Math.round((area.width - width) / 2), area.width - width),
      y: area.y + clamp(moved?.y ?? area.height - height - margin, area.height - height),
      width,
      height,
    };
  };

  const open = (path: string, bounds: Rectangle, focusable: boolean, onReady: (window: BrowserWindow) => void) => {
    const url = appUrl(`/widget/${path}?transparent=1`);
    const window = createFrame(bounds, focusable, () => url);
    window.once('ready-to-show', () => {
      if (!hidden && !window.isDestroyed()) onReady(window);
    });
    void window.loadURL(url).catch(() => undefined);
    return window;
  };

  const raise = () => {
    if (hidden) return;
    for (const { window } of panels.values()) if (window.isVisible()) window.moveTop();
  };

  const closeAll = () => {
    for (const { window } of panels.values()) window.destroy();
    panels.clear();
    shade?.destroy();
    shade = null;
  };

  return {
    raise,
    panels: () => [...panels.values()].map(({ window }) => window),
    isPanel: (sender) => [...panels.values()].some(({ window }) => window.webContents === sender),
    show(screens, active) {
      areas = new Map(screens.map(({ id, workArea }) => [id, workArea]));
      if (screens.length === 0) {
        closeAll();
        return;
      }
      for (const [id, { window }] of panels) {
        if (areas.has(id)) continue;
        panels.delete(id);
        window.destroy();
      }
      for (const [id, area] of areas) {
        const known = panels.get(id);
        if (known) {
          if (!known.start) placeWindow(known.window, boundsOf(known, area));
          continue;
        }
        const panel: Omit<Panel, 'window'> = { screen: id, moved: null, start: null };
        const bounds = boundsOf(panel as Panel, area);
        const window = open('panel', bounds, true, (ready) => {
          ready.setAlwaysOnTop(true);
          // С фокусом сразу работает Escape. Берётся он у «Орбиты», где только что нажали «Править».
          if (id === active) ready.show();
          else ready.showInactive();
          placeWindow(ready, boundsOf(panels.get(id) ?? (panel as Panel), areas.get(id) ?? area));
          raise();
        });
        panels.set(id, { ...panel, window });
      }
      // Заранее: при первом переносе ждать страницу некогда.
      shade ??= open('shadow', { x: 0, y: 0, width: 100, height: 100 }, false, () => undefined);
      shade.setIgnoreMouseEvents(true);
      raise();
    },
    shadow(bounds, under) {
      if (!shade) return;
      if (!bounds) {
        shade.hide();
        return;
      }
      placeWindow(shade, bounds);
      if (hidden || shade.isVisible()) return;
      shade.setAlwaysOnTop(true);
      shade.showInactive();
      shade.moveTop();
      under?.moveTop();
      raise();
    },
    drag(sender, { mode, dx, dy }, done) {
      const panel = [...panels.values()].find(({ window }) => window.webContents === sender);
      if (!panel || mode !== 'move') throw new Error('Панель только двигают');
      panel.start ??= panel.window.getBounds();
      const wanted = { ...panel.start, x: panel.start.x + dx, y: panel.start.y + dy };
      // Монитор тот, где её отпустили бы, но своя панель есть на каждом нужном, поэтому за край своего она не уходит.
      const area = areas.get(panel.screen) ?? screen.getDisplayMatching(wanted).workArea;
      panel.moved = { x: wanted.x - area.x, y: wanted.y - area.y };
      const bounds = boundsOf(panel, area);
      placeWindow(panel.window, bounds);
      if (!done) return;
      panel.start = null;
      panel.moved = { x: bounds.x - area.x, y: bounds.y - area.y };
      raise();
    },
  };
}
