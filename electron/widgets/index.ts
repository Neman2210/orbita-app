import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { app, BrowserWindow, screen, type Rectangle, type WebContents } from 'electron';
import { z } from 'zod';
import { widgetOpacity, type DesktopWidgetsState, type WidgetShift, type WidgetWindowState } from '../../src/platform/types.ts';
import { hidden } from '../desktop/env.ts';
import { handle, handleWidget, markWidget } from '../ipc/guard.ts';
import { appUrl } from '../origin.ts';
import { widgetsEvent, widgetStateEvent } from '../shared/bridge.ts';
import { glassFor, useGlass } from './glass.ts';
import { allowFocus, createLayer, letGo } from './layer.ts';
import { freeSpot, homeScreen, moveToScreen, put, resolve, shifted, withSize, type Screen } from './places.ts';
import { maxWidgets, opacity, openStore, widgetName, widgetSize, type Item } from './store.ts';

const distance = z.number().min(-20_000).max(20_000);
const shiftSchema: z.ZodType<WidgetShift> = z.strictObject({ mode: z.enum(['move', 'resize']), dx: distance, dy: distance });
const itemId = z.uuid();

interface Live {
  window: BrowserWindow;
  /** Что открыто в окне: при смене содержимого страница загружается заново. */
  widget: string;
  /** Место до начала перетаскивания. */
  start: Rectangle | null;
}

const screensNow = (): Screen[] => {
  const primary = screen.getPrimaryDisplay().id;
  return screen.getAllDisplays().map(({ id, label, workArea }) => ({ id: String(id), label, workArea, primary: id === primary }));
};

const urlOf = ({ widget, size, opacity: density }: Item) =>
  appUrl(`/widget/${widget}?${new URLSearchParams({ size, transparent: '1', opacity: String(density) }).toString()}`);

/** Виджеты на рабочем столе: по окну на каждый. Показывает сохранённые и принимает команды из настроек и самих окон. */
export async function startWidgets(getMainWindow: () => BrowserWindow | null): Promise<void> {
  const file = openStore();
  const live = new Map<string, Live>();
  let items: Item[] = [];
  let editing = false;
  let quitting = false;

  // Во время правки виджеты лежат поверх окон, а тот, где печатают, ведёт себя как обычное окно.
  const layer = createLayer(
    () =>
      editing
        ? []
        : [...live.values()].map(({ window }) => window).filter((window) => window.isVisible() && !window.isFocused()),
    () => !hidden && live.size > 0,
    // Подмена помощника нужна тестам, в собранном приложении её нет.
    { onBlocked: () => pushStates(), program: app.isPackaged ? undefined : process.env.ORBITA_WIDGET_SHELL },
  );

  const stateOf = (item: Item, bounds: Rectangle): WidgetWindowState => ({
    size: item.size,
    opacity: item.opacity,
    editing,
    background: glassFor(bounds),
  });

  const listState = (): DesktopWidgetsState => {
    const screens = screensNow();
    return {
      editing,
      blocked: layer.blocked(),
      screens: screens.map(({ id, label, primary }, index) => ({
        id,
        title: `${label || `Монитор ${index + 1}`}${primary ? ' (основной)' : ''}`,
      })),
      widgets: items.map((item) => ({
        id: item.id,
        widget: item.widget,
        size: item.size,
        opacity: item.opacity,
        screen: resolve(item, screens)?.screen.id ?? '',
        away: !homeScreen(item, screens),
      })),
    };
  };

  function placeWindow(window: BrowserWindow, bounds: Rectangle): void {
    window.setBounds(bounds);
    // При переходе на монитор с другим масштабом Windows меняет размер окна по-своему.
    const { width, height } = window.getBounds();
    if (Math.abs(width - bounds.width) > 1 || Math.abs(height - bounds.height) > 1) window.setBounds(bounds);
  }

  function open(item: Item, bounds: Rectangle): Live {
    const window = new BrowserWindow({
      ...bounds,
      show: false,
      title: 'Виджет Орбиты',
      frame: false,
      transparent: true,
      hasShadow: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      // Служебное окно: его нет ни на панели задач, ни в Alt+Tab. Без активации нажатие не поднимает его над другими.
      type: 'toolbar',
      skipTaskbar: true,
      focusable: false,
      webPreferences: {
        preload: join(__dirname, 'preload.cjs'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webviewTag: false,
        spellcheck: false,
        // Закрытый другими окнами виджет не рисует. Невидимая страница в тестах иначе стояла бы на месте.
        backgroundThrottling: !hidden,
      },
    });
    // При масштабе 125% новое окно без рамки получается на пару пикселей выше, чем просили.
    placeWindow(window, bounds);
    const { webContents } = window;
    markWidget(webContents);
    webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    webContents.on('will-navigate', (event) => event.preventDefault());
    webContents.on('render-process-gone', (_event, { reason }) => {
      if (reason === 'clean-exit') return;
      setTimeout(() => {
        const current = items.find(({ id }) => id === item.id);
        if (current && !window.isDestroyed()) void window.loadURL(urlOf(current)).catch(() => undefined);
      }, 3_000);
    });
    // Alt+F4 виджет не закрывает: убирают его в правке. Настоящий выход и завершение Windows проходят.
    window.on('session-end', () => (quitting = true));
    window.on('close', (event) => {
      if (!quitting) event.preventDefault();
    });
    window.on('closed', () => {
      if (live.get(item.id)?.window === window) live.delete(item.id);
    });
    // Напечатали что нужно: окно снова не активируется и уходит под остальные.
    window.on('blur', () => {
      if (editing || window.isDestroyed()) return;
      letGo(window);
      layer.sink();
    });
    window.on('focus', () => layer.sink());
    window.once('ready-to-show', () => {
      if (!hidden) void layer.ready().then(show);
    });
    const show = () => {
      if (window.isDestroyed()) return;
      window.showInactive();
      const now = items.find(({ id }) => id === item.id);
      placeWindow(window, (now && boundsOf(now)) ?? bounds);
      if (editing) window.setAlwaysOnTop(true);
      layer.sink();
    };
    if (editing) allowFocus(window);
    void window.loadURL(urlOf(item)).catch(() => undefined);
    return { window, widget: item.widget, start: null };
  }

  /** Приводит окна к списку: открывает новые, закрывает убранные, ставит на места. */
  function render(): void {
    for (const [id, { window }] of live) {
      if (items.some((item) => item.id === id)) continue;
      live.delete(id);
      window.destroy();
    }
    if (items.length === 0) editing = false;
    useGlass(items.length > 0, pushStates);
    const screens = screensNow();
    for (const item of items) {
      const place = resolve(item, screens);
      if (!place) continue;
      const current = live.get(item.id);
      if (!current) {
        live.set(item.id, open(item, place.bounds));
        continue;
      }
      if (!current.start) placeWindow(current.window, place.bounds);
      if (current.widget !== item.widget) {
        current.widget = item.widget;
        void current.window.loadURL(urlOf(item)).catch(() => undefined);
      }
    }
    pushStates();
    layer.sink();
  }

  function pushStates(): void {
    for (const item of items) {
      const window = live.get(item.id)?.window;
      if (window) window.webContents.send(widgetStateEvent, stateOf(item, window.getBounds()));
    }
    const main = getMainWindow();
    if (main && !main.isDestroyed()) main.webContents.send(widgetsEvent, listState());
  }

  async function save(edit: (current: Item[]) => Item[]): Promise<void> {
    try {
      ({ items } = await file.update((current) => ({ items: edit(current.items) })));
    } finally {
      // Не сохранилось: окна возвращаются туда, где стояли.
      if (!quitting) render();
    }
  }
  const change = (id: string, edit: (item: Item) => Item) =>
    save((current) => current.map((item) => (item.id === id ? edit(item) : item)));

  function setEditing(next: boolean): void {
    if (editing === next || (next && items.length === 0)) return;
    editing = next;
    const windows = [...live.values()].map((current) => {
      current.start = null;
      if (!hidden) current.window.setAlwaysOnTop(next);
      return current.window;
    });
    if (next) windows.forEach(allowFocus);
    const active = windows.find((window) => window.isFocused());
    if (!next) windows.filter((window) => window !== active).forEach(letGo);
    render();
    // Правку закончили в самом виджете: остальные уже внизу, фокус уходит окну, которое было под ним.
    if (!next) active?.setFocusable(false);
  }

  const boundsOf = (item: Item) => resolve(item, screensNow())?.bounds;
  const shift = (id: string, by: WidgetShift) =>
    change(id, (item) => {
      const bounds = boundsOf(item);
      return bounds ? put(item, shifted(bounds, by, item.size), screensNow()) : item;
    });
  const remove = (id: string) => save((current) => current.filter((item) => item.id !== id));

  handle('widgets:get', [], listState);
  handle('widgets:add', [widgetName, widgetSize], async (widget, size) => {
    if (items.length >= maxWidgets) throw new Error('Виджетов слишком много');
    const screens = screensNow();
    const main = getMainWindow();
    const near = main && String(screen.getDisplayMatching(main.getBounds()).id);
    const target = screens.find(({ id }) => id === near) ?? screens[0];
    if (!target) throw new Error('Монитор не найден');
    await save((current) => {
      const taken = current.flatMap((item) => resolve(item, screens)?.bounds ?? []);
      const blank: Item = { id: randomUUID(), widget, size, opacity: widgetOpacity.initial, home: target.id, places: {} };
      return [...current, put(blank, freeSpot(size, target, taken), screens)];
    });
  });
  handle(
    'widgets:update',
    [itemId, z.strictObject({ widget: widgetName, size: widgetSize, opacity, screen: z.string().max(40) }).partial()],
    (id, { screen: target, size, ...look }) =>
      change(id, (item) => {
        const sized = withSize({ ...item, ...look }, size ?? item.size);
        return target === undefined ? sized : moveToScreen(sized, target, screensNow());
      }),
  );
  handle('widgets:shift', [itemId, shiftSchema], shift);
  handle('widgets:remove', [itemId], remove);
  handle('widgets:set-editing', [z.boolean()], setEditing);

  const own = (sender: WebContents): { item: Item; current: Live } => {
    for (const item of items) {
      const current = live.get(item.id);
      if (current?.window.webContents === sender) return { item, current };
    }
    throw new Error('Этого виджета уже нет');
  };
  /** Менять себя виджет может только в режиме правки. */
  const edited = (sender: WebContents) => {
    if (!editing) throw new Error('Правка выключена');
    return own(sender);
  };
  handleWidget('widget:get', [], (sender) => {
    const { item, current } = own(sender);
    return stateOf(item, current.window.getBounds());
  });
  handleWidget('widget:drag', [shiftSchema, z.boolean()], async (sender, by, done) => {
    const { item, current } = edited(sender);
    current.start ??= boundsOf(item) ?? current.window.getBounds();
    const bounds = shifted(current.start, by, item.size);
    if (!done) {
      placeWindow(current.window, bounds);
      sender.send(widgetStateEvent, stateOf(item, bounds));
      return;
    }
    current.start = null;
    await change(item.id, (saved) => put(saved, bounds, screensNow()));
  });
  handleWidget('widget:resize', [widgetSize], (sender, size) => change(edited(sender).item.id, (item) => withSize(item, size)));
  handleWidget('widget:remove', [], (sender) => remove(edited(sender).item.id));
  handleWidget('widget:finish-editing', [], () => setEditing(false));
  handleWidget('widget:focus', [], (sender) => {
    const { window } = own(sender).current;
    if (editing) return;
    allowFocus(window);
    if (!hidden) window.focus();
  });

  app.on('before-quit', () => (quitting = true));
  // Страница не дала выйти: виджеты, которые уже успели закрыться, возвращаются.
  getMainWindow()?.webContents.on('will-prevent-unload', () => {
    quitting = false;
    relayout();
  });

  // Отключённый монитор, новое разрешение или масштаб приходят пачкой событий.
  let timer: NodeJS.Timeout | undefined;
  const relayout = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (quitting) return;
      try {
        render();
      } catch (error) {
        // Иначе Electron показал бы системное окно с ошибкой.
        console.error('Не удалось расставить виджеты', error);
      }
    }, 300);
  };
  screen.on('display-added', relayout);
  screen.on('display-removed', relayout);
  screen.on('display-metrics-changed', relayout);

  try {
    ({ items } = await file.read());
  } catch {
    console.error('Не удалось прочитать виджеты рабочего стола');
  }
  render();
}
