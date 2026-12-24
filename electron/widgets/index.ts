import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { app, BrowserWindow, screen, type Rectangle, type WebContents } from 'electron';
import { z } from 'zod';
import {
  todayPage,
  widgetOpacity,
  type DesktopWidgetsState,
  type TypingTile,
  type WidgetShift,
  type WidgetWindowState,
} from '../../src/platform/types.ts';
import { hidden } from '../desktop/env.ts';
import { handle, handleWidget, markWidget } from '../ipc/guard.ts';
import { appUrl } from '../origin.ts';
import { widgetsEvent, widgetStateEvent } from '../shared/bridge.ts';
import { glassFor, useGlass } from './glass.ts';
import { allowFocus, createLayer, letGo } from './layer.ts';
import { freeSpot, homeScreen, isPage, moveToScreen, onWholeScreen, put, resolve, shifted, withSize, type Screen } from './places.ts';
import { maxWidgets, opacity, openStore, widgetName, widgetSize, type Item } from './store.ts';

const distance = z.number().min(-20_000).max(20_000);
const shiftSchema: z.ZodType<WidgetShift> = z.strictObject({ mode: z.enum(['move', 'resize', 'left']), dx: distance, dy: distance });
const tileSchema: z.ZodType<TypingTile> = z.strictObject({
  widget: widgetName,
  size: widgetSize,
  x: distance,
  y: distance,
  width: distance,
  height: distance,
});
const itemId = z.uuid();

interface Live {
  window: BrowserWindow;
  /** Что открыто в окне: при смене содержимого страница загружается заново. */
  widget: string;
  /** Место до начала перетаскивания. */
  start: Rectangle | null;
  /** Уже под остальными окнами. */
  placed: boolean;
}

/** Окно, в котором печатают вместо страницы «Сегодня». */
interface Typing {
  window: BrowserWindow;
  widget: string;
  size: Item['size'];
}

const screensNow = (): Screen[] => {
  const primary = screen.getPrimaryDisplay().id;
  return screen.getAllDisplays().map(({ id, label, workArea }) => ({ id: String(id), label, workArea, primary: id === primary }));
};

const urlOf = ({ widget, size, opacity: density }: Pick<Item, 'widget' | 'size' | 'opacity'>) =>
  appUrl(`/widget/${widget}?${new URLSearchParams({ size, transparent: '1', opacity: String(density) }).toString()}`);

/** Виджеты на рабочем столе: по окну на каждый. Показывает сохранённые и принимает команды из настроек и самих окон. */
export async function startWidgets(getMainWindow: () => BrowserWindow | null): Promise<void> {
  const file = openStore();
  const live = new Map<string, Live>();
  let items: Item[] = [];
  let typing: Typing | null = null;
  let editing = false;
  let quitting = false;

  // Во время правки виджеты лежат поверх окон, а тот, где печатают, ведёт себя как обычное окно.
  const layer = createLayer(
    () => (editing ? [] : inOrder().filter((window) => window.isVisible() && !window.isFocused())),
    () => !hidden && live.size > 0,
    // Подмена помощника нужна тестам, в собранном приложении её нет.
    { onBlocked: () => pushStates(), program: app.isPackaged ? undefined : process.env.ORBITA_WIDGET_SHELL },
  );

  /** Окна сверху вниз: страница «Сегодня» всегда под виджетами. */
  function inOrder(): BrowserWindow[] {
    const all = [...live.values()];
    return [...all.filter((one) => !isPage(one)), ...all.filter(isPage)].map(({ window }) => window);
  }

  const stateOf = (item: Item, bounds: Rectangle): WidgetWindowState => ({
    placed: live.get(item.id)?.placed ?? false,
    typing: false,
    size: item.size,
    opacity: item.opacity,
    editing,
    background: glassFor(bounds),
  });
  const typingState = ({ window, size }: Typing): WidgetWindowState => ({
    placed: true,
    typing: true,
    size,
    opacity: items.find(isPage)?.opacity ?? widgetOpacity.initial,
    editing: false,
    background: glassFor(window.getBounds()),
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
    const extra = () => {
      const { width, height } = window.getBounds();
      return { width: width - bounds.width, height: height - bounds.height };
    };
    const isOff = ({ width, height }: ReturnType<typeof extra>) => Math.abs(width) > 1 || Math.abs(height) > 1;
    window.setBounds(bounds);
    // При переходе на монитор с другим масштабом Windows меняет размер окна по-своему.
    if (isOff(extra())) window.setBounds(bounds);
    const { width, height } = extra();
    // При дробном масштабе окно округляется вверх на пару пикселей и вылезло бы за монитор или карточку.
    if (isOff({ width, height })) window.setBounds({ ...bounds, width: bounds.width - width, height: bounds.height - height });
  }

  /** Окно виджета без рамки и без лишних прав, пока не показано. `current`: что в нём открыть после сбоя страницы. */
  function createFrame(bounds: Rectangle, focusable: boolean, current: () => string | null): BrowserWindow {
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
      focusable,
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
        const url = current();
        if (url && !window.isDestroyed()) void window.loadURL(url).catch(() => undefined);
      }, 3_000);
    });
    // Alt+F4 виджет не закрывает: убирают его в правке. Настоящий выход и завершение Windows проходят.
    window.on('session-end', () => (quitting = true));
    window.on('close', (event) => {
      if (!quitting) event.preventDefault();
    });
    return window;
  }

  function open(item: Item, bounds: Rectangle): Live {
    const page = isPage(item);
    const window = createFrame(bounds, false, () => {
      const current = items.find(({ id }) => id === item.id);
      return current ? urlOf(current) : null;
    });
    const opened: Live = { window, widget: item.widget, start: null, placed: hidden };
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
    const ready = () => {
      if (!hidden) void layer.ready().then(show);
    };
    // Страница ничего не рисует, пока не легла вниз, и `ready-to-show` от неё не дождаться.
    if (page) window.webContents.once('did-finish-load', ready);
    else window.once('ready-to-show', ready);
    const show = () => {
      if (window.isDestroyed()) return;
      window.showInactive();
      const now = items.find(({ id }) => id === item.id);
      placeWindow(window, (now && boundsOf(now)) ?? bounds);
      if (editing) putOnTop();
      layer.sink();
      void layer.placed().then(() => {
        opened.placed = true;
        if (!quitting) pushStates();
      });
    };
    if (editing && !page) allowFocus(window);
    void window.loadURL(urlOf(item)).catch(() => undefined);
    return opened;
  }

  /** Правка: всё поверх окон, страница «Сегодня» ниже виджетов. */
  function putOnTop(): void {
    for (const window of inOrder().reverse()) {
      window.setAlwaysOnTop(true);
      window.moveTop();
    }
  }

  /** Поле ввода со страницы «Сегодня»: то же самое, но в окне, которому можно отдать фокус. */
  function openTyping(page: Live, { widget, size, ...tile }: TypingTile): void {
    const area = page.window.getBounds();
    const x = Math.max(0, Math.round(tile.x));
    const y = Math.max(0, Math.round(tile.y));
    const bounds = {
      x: area.x + x,
      y: area.y + y,
      width: Math.round(Math.min(tile.x + tile.width, area.width)) - x,
      height: Math.round(Math.min(tile.y + tile.height, area.height)) - y,
    };
    if (bounds.width < 1 || bounds.height < 1) throw new Error('Карточка вне страницы');
    if (typing && typing.widget !== widget) closeTyping();
    if (typing) {
      typing.size = size;
      placeWindow(typing.window, bounds);
      pushStates();
      if (!hidden) typing.window.show();
      return;
    }
    const url = () => urlOf({ widget, size: opened.size, opacity: typingState(opened).opacity });
    const window = createFrame(bounds, true, url);
    const opened: Typing = { window, widget, size };
    typing = opened;
    window.on('closed', () => {
      if (typing === opened) typing = null;
    });
    // Набранное остаётся в спрятанном окне. Прятать активное окно безопасно: фокус Windows возвращает прежней программе.
    window.on('blur', () => {
      if (!window.isDestroyed()) window.hide();
    });
    window.webContents.on('before-input-event', (event, { type, key }) => {
      if (type !== 'keyDown' || key !== 'Escape') return;
      event.preventDefault();
      window.hide();
    });
    window.once('ready-to-show', () => {
      if (!hidden) window.show();
    });
    void window.loadURL(url()).catch(() => undefined);
  }

  function closeTyping(): void {
    const old = typing;
    typing = null;
    old?.window.destroy();
  }

  /** Приводит окна к списку: открывает новые, закрывает убранные, ставит на места. */
  function render(): void {
    for (const [id, { window }] of live) {
      if (items.some((item) => item.id === id)) continue;
      live.delete(id);
      window.destroy();
    }
    if (items.length === 0) editing = false;
    if (!items.some(isPage)) closeTyping();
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
    typing?.window.webContents.send(widgetStateEvent, typingState(typing));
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
    typing?.window.hide();
    for (const current of live.values()) current.start = null;
    if (!hidden && next) putOnTop();
    if (!hidden && !next) inOrder().forEach((window) => window.setAlwaysOnTop(false));
    // Страница «Сегодня» не активируется и в правке: иначе нажатие подняло бы её над виджетами.
    const windows = [...live.values()].filter((one) => !isPage(one)).map(({ window }) => window);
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
      return bounds ? put(item, shifted(item, bounds, by, screensNow()), screensNow()) : item;
    });
  const remove = (id: string) => save((current) => current.filter((item) => item.id !== id));

  handle('widgets:get', [], listState);
  handle('widgets:add', [widgetName, widgetSize], async (widget, size) => {
    if (items.length >= maxWidgets) throw new Error('Виджетов слишком много');
    const page = widget === todayPage;
    const screens = screensNow();
    const main = getMainWindow();
    const near = main && String(screen.getDisplayMatching(main.getBounds()).id);
    const target = screens.find(({ id }) => id === near) ?? screens[0];
    if (!target) throw new Error('Монитор не найден');
    await save((current) => {
      if (page && current.some(isPage)) return current;
      // Виджеты лежат поверх страницы «Сегодня», места она не занимает.
      const taken = current.filter((item) => !isPage(item)).flatMap((item) => resolve(item, screens)?.bounds ?? []);
      const blank: Item = { id: randomUUID(), widget, size, opacity: widgetOpacity.initial, home: target.id, places: {} };
      return [...current, page ? onWholeScreen(blank, target) : put(blank, freeSpot(size, target, taken), screens)];
    });
  });
  handle(
    'widgets:update',
    [itemId, z.strictObject({ widget: widgetName, size: widgetSize, opacity, screen: z.string().max(40) }).partial()],
    (id, { screen: target, size, ...look }) =>
      change(id, (item) => {
        if ((look.widget !== undefined || size !== undefined) && (isPage(item) || look.widget === todayPage)) {
          throw new Error('Страницу «Сегодня» на виджет не меняют');
        }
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
    if (typing?.window.webContents === sender) return typingState(typing);
    const { item, current } = own(sender);
    return stateOf(item, current.window.getBounds());
  });
  handleWidget('widget:drag', [shiftSchema, z.boolean()], async (sender, by, done) => {
    const { item, current } = edited(sender);
    current.start ??= boundsOf(item) ?? current.window.getBounds();
    const bounds = shifted(item, current.start, by, screensNow());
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
    // Окно для ввода активно и так.
    if (typing?.window.webContents === sender) return;
    const { item, current } = own(sender);
    if (isPage(item)) throw new Error('Страница «Сегодня» остаётся внизу');
    if (editing) return;
    allowFocus(current.window);
    if (!hidden) current.window.focus();
  });
  handleWidget('widget:type', [tileSchema], (sender, tile) => {
    const { item, current } = own(sender);
    if (editing || !isPage(item) || isPage(tile)) throw new Error('Печатают только со страницы «Сегодня»');
    openTyping(current, tile);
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
