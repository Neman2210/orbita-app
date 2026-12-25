import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { app, BrowserWindow, screen, type Rectangle, type WebContents } from 'electron';
import { z } from 'zod';
import {
  todayPage,
  type ActionResult,
  type CoveredRect,
  type DesktopWidgetsState,
  type TypingTile,
  type WallpaperKind,
  type WidgetShift,
  type WidgetLook,
  type WidgetWindowState,
} from '../../src/platform/types.ts';
import { hidden } from '../desktop/env.ts';
import { setWidgetsItem } from '../desktop/tray.ts';
import { handle, handleHideButton, handleWidget, markWidget } from '../ipc/guard.ts';
import { appUrl } from '../origin.ts';
import { widgetsEvent, widgetStateEvent } from '../shared/bridge.ts';
import { glassFor, isMixed, useGlass } from './glass.ts';
import { createHideButtons } from './hideButton.ts';
import { allowFocus, createLayer, letGo } from './layer.ts';
import {
  dragged,
  homeScreen,
  isPage,
  landing,
  layoutOf,
  moveToScreen,
  nudge,
  put,
  tidied,
  toCells,
  withNew,
  withSize,
  type Screen,
} from './places.ts';
import { createShortcut } from './shortcut.ts';
import { background, clear, initialLook, keepOldFile, maxWidgets, opacity, openStore, widgetName, widgetSize, type Item, type Saved } from './store.ts';
import { createEditTools } from './tools.ts';

const distance = z.number().min(-20_000).max(20_000);
const shiftSchema: z.ZodType<WidgetShift> = z.strictObject({
  mode: z.enum(['move', 'resize', 'left']),
  dx: distance,
  dy: distance,
  cells: z.boolean().optional(),
});
const tileSchema: z.ZodType<TypingTile> = z.strictObject({
  widget: widgetName,
  size: widgetSize,
  x: distance,
  y: distance,
  width: distance,
  height: distance,
});
const itemId = z.uuid();

const done: ActionResult = { ok: true };
const noRoom = (message: string): ActionResult => ({ ok: false, reason: 'no-room', message });
const crowded = 'Все виджеты не помещаются. Убери лишний или выбери размер меньше.';

interface Live {
  window: BrowserWindow;
  /** Что открыто в окне: при смене содержимого страница загружается заново. */
  widget: string;
  /** Место до начала перетаскивания. */
  start: Rectangle | null;
  /** Уже под остальными окнами. */
  placed: boolean;
  /** Кладёт окно на стол. `null`: страница ещё не загрузилась или помощник не готов. */
  show: (() => void) | null;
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

const urlOf = ({ widget, size }: Pick<Item, 'widget' | 'size'>, { opacity: density }: WidgetLook) =>
  appUrl(`/widget/${widget}?${new URLSearchParams({ size, transparent: '1', opacity: String(density) }).toString()}`);

/** Виджеты на рабочем столе: по окну на каждый. Показывает сохранённые и принимает команды из настроек и самих окон. */
export async function startWidgets(getMainWindow: () => BrowserWindow | null): Promise<void> {
  const file = openStore();
  const live = new Map<string, Live>();
  let items: Item[] = [];
  let look = initialLook;
  let before: Saved['before'] = null;
  let typing: Typing | null = null;
  let editing = false;
  /** Всё спрятано со стола. Пока так, ни одно окно с данными не показывается: это проверяет каждый показ. */
  let concealed = false;
  let quitting = false;

  // Во время правки виджеты лежат поверх окон, а тот, где печатают, ведёт себя как обычное окно.
  const layer = createLayer(
    () => (editing ? [] : [...buttons.windows(), ...inOrder()].filter((window) => window.isVisible() && !(window.isFocused() && window.isFocusable()))),
    () => !hidden && items.length > 0,
    // Подмена помощника нужна тестам, в собранном приложении её нет.
    { onBlocked: () => pushStates(), onLive: () => pushStates(), program: app.isPackaged ? undefined : process.env.ORBITA_WIDGET_SHELL },
  );

  /** Окна сверху вниз: страница «Сегодня» всегда под виджетами. */
  function inOrder(): BrowserWindow[] {
    const all = [...live.values()];
    return [...all.filter((one) => !isPage(one)), ...all.filter(isPage)].map(({ window }) => window);
  }

  const spotsNow = () => layoutOf(items, screensNow());
  /** Своё у виджета важнее общего. */
  const lookOf = (item: Item): WidgetLook => ({
    background: item.background ?? look.background,
    opacity: item.opacity ?? look.opacity,
    clear: item.clear ?? look.clear,
  });
  const wallpaperNow = (): WallpaperKind => (layer.live() ? 'live' : isMixed() ? 'mixed' : 'still');
  /** Под живыми обоями картинка Windows не видна: копию её не показываем. */
  const pictureFor = (bounds: Rectangle) => (layer.live() ? null : glassFor(bounds));

  /** Окна, которые лежат поверх страницы «Сегодня». Под ними она пустая: сквозь прозрачную карточку её текст мешал бы. */
  function coveredOn(page: Rectangle): CoveredRect[] {
    const over = [...live.values()].filter((one) => !isPage(one) && (hidden || one.window.isVisible())).map(({ window }) => window);
    if (typing?.window.isVisible()) over.push(typing.window);
    return over
      .map((window) => window.getBounds())
      .filter(({ x, y, width, height }) => x < page.x + page.width && page.x < x + width && y < page.y + page.height && page.y < y + height)
      .map((bounds) => ({ ...bounds, x: bounds.x - page.x, y: bounds.y - page.y }));
  }

  const stateOf = (item: Item, bounds: Rectangle): WidgetWindowState => ({
    placed: live.get(item.id)?.placed ?? false,
    typing: false,
    size: spotsNow().get(item.id)?.size ?? item.size,
    look: lookOf(item),
    editing,
    hidden: concealed,
    canRestore: before !== null,
    background: pictureFor(bounds),
    wallpaper: wallpaperNow(),
    covered: isPage(item) ? coveredOn(bounds) : [],
  });
  const pageLook = () => {
    const page = items.find(isPage);
    return page ? lookOf(page) : look;
  };
  const typingState = ({ window, size }: Typing): WidgetWindowState => ({
    placed: true,
    typing: true,
    size,
    look: pageLook(),
    editing: false,
    hidden: concealed,
    canRestore: false,
    background: pictureFor(window.getBounds()),
    wallpaper: wallpaperNow(),
    covered: [],
  });

  const listState = (): DesktopWidgetsState => {
    const screens = screensNow();
    const spots = layoutOf(items, screens);
    return {
      editing,
      look,
      wallpaper: wallpaperNow(),
      canRestore: before !== null,
      blocked: layer.blocked(),
      hidden: concealed,
      shortcut: shortcut.state(),
      screens: screens.map(({ id, label, primary }, index) => ({
        id,
        title: `${label || `Монитор ${index + 1}`}${primary ? ' (основной)' : ''}`,
      })),
      widgets: items.map((item) => ({
        id: item.id,
        widget: item.widget,
        size: spots.get(item.id)?.size ?? item.size,
        opacity: item.opacity,
        clear: item.clear,
        background: item.background,
        screen: spots.get(item.id)?.screen.id ?? '',
        noRoom: spots.get(item.id)?.bounds === null,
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
      return current ? urlOf(current, lookOf(current)) : null;
    });
    const opened: Live = { window, widget: item.widget, start: null, placed: hidden, show: null };
    window.on('closed', () => {
      if (live.get(item.id)?.window === window) live.delete(item.id);
    });
    // Напечатали что нужно: окно снова не активируется и уходит под остальные.
    window.on('blur', () => {
      if (editing || window.isDestroyed()) return;
      letGo(window);
      layer.sink();
    });
    window.on('focus', () => {
      layer.sink();
      // Нажатие в правке поднимает виджет, а панель с «Готово» должна остаться выше.
      if (editing) tools.raise();
    });
    const ready = () => {
      if (hidden) return;
      void layer.ready().then(() => {
        opened.show = show;
        show();
      });
    };
    // Страница ничего не рисует, пока не легла вниз, и `ready-to-show` от неё не дождаться.
    if (page) window.webContents.once('did-finish-load', ready);
    else window.once('ready-to-show', ready);
    const show = () => {
      if (window.isDestroyed() || concealed) return;
      window.showInactive();
      const now = items.find(({ id }) => id === item.id);
      placeWindow(window, (now && spotsNow().get(now.id)?.bounds) ?? bounds);
      if (editing) putOnTop();
      layer.sink();
      void layer.placed().then(() => {
        if (concealed) return;
        opened.placed = true;
        if (!quitting) pushStates();
      });
    };
    if (editing && !page) allowFocus(window);
    void window.loadURL(urlOf(item, lookOf(item))).catch(() => undefined);
    return opened;
  }

  /** Правка: всё поверх окон, страница «Сегодня» ниже виджетов. */
  function putOnTop(): void {
    for (const window of inOrder().reverse()) {
      window.setAlwaysOnTop(true);
      window.moveTop();
    }
    tools.raise();
  }

  const tools = createEditTools(createFrame, placeWindow);
  const buttons = createHideButtons(createFrame, placeWindow, layer);
  const shortcut = createShortcut(() => {
    // Сочетание держат: Windows повторяет его. Спрятать можно всегда, а обратно только новым нажатием.
    const now = Date.now();
    const held = now - pressedAt < 600;
    pressedAt = now;
    if (!concealed || !held) flip();
  });
  let pressedAt = 0;
  /** Монитор, где только что нажали «Править»: его панель сразу получает фокус, и работает Escape. */
  let startedOn: string | null = null;

  /** Панель правки стоит на каждом мониторе, где есть виджеты. */
  function showTools(): void {
    if (!editing) {
      tools.show([], null);
      return;
    }
    const used = new Set([...spotsNow().values()].map(({ screen: { id } }) => id));
    tools.show(screensNow().filter(({ id }) => used.has(id)), startedOn);
    startedOn = null;
  }

  /** Кнопка «Скрыть виджеты» на каждом мониторе, где они есть. В правке вместо неё панель. */
  function showButtons(): void {
    const used = new Set([...spotsNow().values()].flatMap(({ screen: { id }, bounds }) => (bounds ? [id] : [])));
    const all = screensNow();
    buttons.show(editing ? [] : all.filter(({ id }) => used.has(id)), all);
    setWidgetsItem(items.length > 0 ? { hidden: concealed, toggle: flip } : null);
    shortcut.use(items.length > 0);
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
      if (!hidden && !concealed) typing.window.show();
      return;
    }
    const url = () => urlOf({ widget, size: opened.size }, pageLook());
    const window = createFrame(bounds, true, url);
    const opened: Typing = { window, widget, size };
    typing = opened;
    window.on('closed', () => {
      if (typing === opened) typing = null;
    });
    window.on('show', pushPage);
    window.on('hide', pushPage);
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
      if (!hidden && !concealed) window.show();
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
    const spots = spotsNow();
    for (const item of items) {
      const bounds = spots.get(item.id)?.bounds;
      const current = live.get(item.id);
      if (!bounds) {
        // На этом мониторе места нет. Освободится, и окно откроется снова.
        live.delete(item.id);
        current?.window.destroy();
        continue;
      }
      if (!current) {
        // Спрятанному окно ни к чему: откроется, когда виджеты вернут.
        if (concealed) continue;
        live.set(item.id, open(item, bounds));
        continue;
      }
      if (!current.start) placeWindow(current.window, bounds);
      if (current.widget !== item.widget) {
        current.widget = item.widget;
        void current.window.loadURL(urlOf(item, lookOf(item))).catch(() => undefined);
      }
    }
    showTools();
    showButtons();
    pushStates();
    layer.sink();
  }

  function pushStates(): void {
    for (const item of items) {
      const window = live.get(item.id)?.window;
      if (window) window.webContents.send(widgetStateEvent, stateOf(item, window.getBounds()));
    }
    typing?.window.webContents.send(widgetStateEvent, typingState(typing));
    for (const panel of [...tools.panels(), ...buttons.windows()]) panel.webContents.send(widgetStateEvent, panelState());
    const main = getMainWindow();
    if (main && !main.isDestroyed()) main.webContents.send(widgetsEvent, listState());
  }

  /** Только страница «Сегодня»: что-то поверх неё сдвинулось. */
  function pushPage(): void {
    const page = items.find(isPage);
    const window = page && live.get(page.id)?.window;
    if (window && !window.isDestroyed()) window.webContents.send(widgetStateEvent, stateOf(page, window.getBounds()));
  }

  const panelState = (): WidgetWindowState => ({
    placed: true,
    typing: false,
    size: 'S',
    look,
    editing,
    hidden: concealed,
    canRestore: before !== null,
    background: null,
    wallpaper: wallpaperNow(),
    covered: [],
  });

  async function save(edit: (current: Saved) => Saved): Promise<void> {
    try {
      ({ items, look, before } = await file.update((current) => ({ ...edit(current), version: 2, hidden: concealed })));
    } finally {
      // Не сохранилось: окна возвращаются туда, где стояли.
      if (!quitting) render();
    }
  }
  /** Правка мест. После неё прежняя раскладка уже ни к чему. `null`: места нет, ничего не меняется. */
  async function rearrange(edit: (current: Item[], screens: Screen[]) => Item[] | null, message: string): Promise<ActionResult> {
    let fits = true;
    await save((current) => {
      const screens = screensNow();
      const next = edit(current.items, screens);
      fits = next !== null;
      // Стрелка упёрлась и ничего не сдвинула: «Вернуть как было» остаётся.
      const same = next && (isDeepStrictEqual(next, current.items) || isDeepStrictEqual(next, toCells(current.items, screens)));
      return next && !same ? { ...current, items: next, before: null } : current;
    });
    return fits ? done : noRoom(message);
  }

  /** Прячет всё сразу, до записи на диск и до любых пересчётов. Окна остаются загруженными, поэтому вернуть их можно мгновенно. */
  function conceal(): void {
    concealed = true;
    typing?.window.hide();
    for (const current of live.values()) {
      current.window.hide();
      current.placed = hidden;
    }
    if (editing) setEditing(false);
    else render();
  }

  function reveal(): void {
    concealed = false;
    // Снизу вверх: страница «Сегодня» первой, иначе она на миг накрыла бы виджеты.
    for (const window of inOrder().reverse()) [...live.values()].find((one) => one.window === window)?.show?.();
    render();
  }

  async function setHidden(next: boolean): Promise<void> {
    if (next && items.length === 0) return;
    if (next !== concealed) (next ? conceal : reveal)();
    // Берётся то, что на столе сейчас: быстрые нажатия подряд кончаются последним.
    await file.update((current) => ({ ...current, hidden: concealed }));
  }
  const saveFailed = () => console.error('Не удалось запомнить, что виджеты скрыты');
  const flip = () => void setHidden(!concealed).catch(saveFailed);

  function setEditing(next: boolean): void {
    if (editing === next || (next && items.length === 0)) return;
    editing = next;
    const main = getMainWindow();
    startedOn = next && main?.isVisible() ? String(screen.getDisplayMatching(main.getBounds()).id) : null;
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
    if (next || !active) return;
    active.setFocusable(false);
    // Windows могла не отдать фокус дальше, а внизу виджет должен быть в любом случае.
    layer.sink();
  }

  const shift = async (id: string, by: WidgetShift) => void (await rearrange((current, screens) => nudge(current, id, by, screens), ''));
  const resize = (id: string, size: Item['size']) =>
    rearrange((current, screens) => withSize(current, id, size, screens), 'Для этого размера не хватает места.');
  const remove = (id: string) =>
    save((current) => ({ ...current, items: toCells(current.items, screensNow()).filter((item) => item.id !== id), before: null }));

  async function tidy(): Promise<ActionResult> {
    let fits = true;
    await save((current) => {
      const next = tidied(current.items, screensNow());
      fits = next !== null;
      // Уже ровно: прежняя раскладка, если её ещё можно вернуть, остаётся.
      if (!next || isDeepStrictEqual(next, toCells(current.items, screensNow()))) return current;
      return { ...current, items: next, before: current.items.map(({ id, home, places }) => ({ id, home, places })) };
    });
    return fits ? done : noRoom(crowded);
  }
  const restore = () =>
    save((current) => ({
      ...current,
      items: current.items.map((item) => ({ ...item, ...current.before?.find(({ id }) => id === item.id) })),
      before: null,
    }));

  handle('widgets:get', [], listState);
  handle('widgets:add', [widgetName, widgetSize, z.boolean()], (widget, size, everything) => {
    if (items.length >= maxWidgets) throw new Error('Виджетов слишком много');
    if (concealed) void setHidden(false).catch(saveFailed);
    const main = getMainWindow();
    const near = main && String(screen.getDisplayMatching(main.getBounds()).id);
    return rearrange((current, screens) => {
      const target = screens.find(({ id }) => id === near) ?? screens[0];
      if (!target) throw new Error('Монитор не найден');
      if (widget === todayPage && current.some(isPage)) return current;
      const blank: Item = { id: randomUUID(), widget, size, opacity: null, clear: null, background: null, home: target.id, places: {} };
      return withNew(current, blank, target, screens) ?? (everything ? tidied(current, screens, blank) : null);
    }, everything ? crowded : 'На рабочем столе нет свободного места.');
  });
  handle(
    'widgets:update',
    [
      itemId,
      z
        .strictObject({ widget: widgetName, size: widgetSize, opacity: opacity.nullable(), clear, background: background.nullable(), screen: z.string().max(40) })
        .partial(),
    ],
    async (id, { screen: target, size, ...change }) => {
      const page = items.some((item) => item.id === id && isPage(item));
      if ((change.widget !== undefined || size !== undefined) && (page || change.widget === todayPage)) {
        throw new Error('Страницу «Сегодня» на виджет не меняют');
      }
      if (size !== undefined) {
        const result = await resize(id, size);
        if (!result.ok) return result;
      }
      if (target !== undefined) {
        const result = await rearrange((current, screens) => moveToScreen(current, id, target, screens), 'На том мониторе нет свободного места.');
        if (!result.ok) return result;
      }
      if (Object.keys(change).length > 0) {
        await save((current) => ({ ...current, items: current.items.map((item) => (item.id === id ? { ...item, ...change } : item)) }));
      }
      return done;
    },
  );
  handle('widgets:set-look', [z.strictObject({ background, opacity, clear }).partial()], (change) =>
    save((current) => ({ ...current, look: { ...current.look, ...change } })),
  );
  handle('widgets:shift', [itemId, shiftSchema], shift);
  handle('widgets:remove', [itemId], remove);
  handle('widgets:arrange', [], tidy);
  handle('widgets:restore', [], restore);
  handle('widgets:set-editing', [z.boolean()], (next) => {
    if (next && concealed) void setHidden(false).catch(saveFailed);
    setEditing(next);
  });
  handle('widgets:set-hidden', [z.boolean()], setHidden);
  handleHideButton('widget-button:set-hidden', [z.boolean()], setHidden);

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
    if (tools.isPanel(sender) || buttons.isButton(sender)) return panelState();
    const { item, current } = own(sender);
    return stateOf(item, current.window.getBounds());
  });
  handleWidget('widget:drag', [shiftSchema, z.boolean()], async (sender, by, finished) => {
    if (tools.isPanel(sender)) {
      tools.drag(sender, by, finished);
      return;
    }
    const { item, current } = edited(sender);
    if (by.cells) {
      await shift(item.id, by);
      return;
    }
    const screens = screensNow();
    const spot = layoutOf(items, screens).get(item.id);
    if (!spot?.bounds) return;
    const isStart = current.start === null;
    current.start ??= spot.bounds;
    const bounds = dragged(item, spot, current.start, by);
    if (!finished) {
      if (isStart && !hidden) current.window.moveTop();
      placeWindow(current.window, bounds);
      if (!isPage(item)) tools.shadow(landing(items, item.id, bounds, by.mode, screens)?.bounds ?? null, current.window);
      if (isStart) tools.raise();
      sender.send(widgetStateEvent, stateOf(item, bounds));
      if (!isPage(item)) pushPage();
      return;
    }
    tools.shadow(null);
    current.start = null;
    // Перенос отменили или не сдвинули: раскладка до «Разложить ровно» остаётся.
    if (by.dx === 0 && by.dy === 0) render();
    else await rearrange((all, now) => put(all, item.id, bounds, by.mode, now), '');
  });
  handleWidget('widget:resize', [widgetSize], (sender, size) => resize(edited(sender).item.id, size));
  handleWidget('widget:remove', [], (sender) => remove(edited(sender).item.id));
  handleWidget('widget:finish-editing', [], () => setEditing(false));
  /** Раскладывает все виджеты только панель, и только пока идёт правка. */
  const onPanel = (sender: WebContents) => {
    if (!editing || !tools.isPanel(sender)) throw new Error('Это делает панель правки');
  };
  handleWidget('widget:arrange', [], (sender) => (onPanel(sender), tidy()));
  handleWidget('widget:restore', [], (sender) => (onPanel(sender), restore()));
  handleWidget('widget:focus', [], (sender) => {
    // Окно для ввода активно и так.
    if (typing?.window.webContents === sender) return;
    const { item, current } = own(sender);
    if (isPage(item)) throw new Error('Страница «Сегодня» остаётся внизу');
    if (editing || concealed) return;
    allowFocus(current.window);
    if (!hidden) current.window.focus();
  });
  handleWidget('widget:type', [tileSchema], (sender, tile) => {
    const { item, current } = own(sender);
    if (editing || concealed || !isPage(item) || isPage(tile)) throw new Error('Печатают только со страницы «Сегодня»');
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
    const saved = await file.read();
    ({ items, look, before, hidden: concealed } = saved);
    if (saved.version === 1 && items.length > 0) await adopt();
  } catch {
    console.error('Не удалось прочитать виджеты рабочего стола');
  }
  render();

  /** Первый запуск с сеткой: прежний файл откладывается, места переходят в клетки. */
  async function adopt(): Promise<void> {
    await keepOldFile();
    ({ items, look, before } = await file.update((current) => ({ ...current, version: 2, items: toCells(current.items, screensNow()) })));
  }
}
