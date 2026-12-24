import { ipcMain, type BrowserWindow, type IpcMainInvokeEvent, type WebContents } from 'electron';
import { z } from 'zod';
import { isAppUrl } from '../origin.ts';
import type { Channel, Channels, WidgetChannel } from '../shared/bridge.ts';

function isTrusted(event: IpcMainInvokeEvent): boolean {
  const frame = event.senderFrame;
  return frame !== null && frame === event.sender.mainFrame && isAppUrl(frame.url);
}

/**
 * Окна виджетов. Помечает их main при создании: адрес страницы для этого не годится,
 * страница может сменить его сама через `history.pushState`.
 */
const widgetWindows = new WeakSet<WebContents>();
export const markWidget = (contents: WebContents): void => void widgetWindows.add(contents);
export const isWidgetWindow = (window: BrowserWindow): boolean => widgetWindows.has(window.webContents);

/** Всё, что виджету можно из общего: открыть ярлык, ссылку и раздел. Новый канал виджетам по умолчанию закрыт. */
const openToWidgets: ReadonlySet<Channel> = new Set(['app:open-section', 'launcher:open-item', 'launcher:open-url']);

type ArgumentSchemas<A extends readonly unknown[]> = { [I in keyof A]: z.ZodType<A[I]> };
type Result<C extends Channel> = Channels[C]['result'] | Promise<Channels[C]['result']>;

function listen<C extends Channel>(
  channel: C,
  args: ArgumentSchemas<Channels[C]['args']>,
  mayCall: (isWidget: boolean) => boolean,
  run: (sender: WebContents, args: Channels[C]['args']) => Result<C>,
): void {
  const schema = z.tuple(args as unknown as [z.ZodType]);
  ipcMain.handle(channel, async (event, ...received: unknown[]) => {
    if (!isTrusted(event) || !mayCall(widgetWindows.has(event.sender))) throw new Error('Отправитель не разрешён');
    const parsed = schema.safeParse(received);
    if (!parsed.success) throw new Error(`Неверные аргументы ${channel}`);
    return run(event.sender, parsed.data as unknown as Channels[C]['args']);
  });
}

/**
 * Обработчик IPC: отправитель и аргументы проверяются всегда. Окнам виджетов открыты только каналы `openToWidgets`.
 *
 *   handle('secrets:get', [z.string().max(100)], (key) => read(key));
 */
export function handle<C extends Exclude<Channel, WidgetChannel>>(
  channel: C,
  args: ArgumentSchemas<Channels[C]['args']>,
  run: (...args: Channels[C]['args']) => Result<C>,
): void {
  listen(channel, args, (isWidget) => !isWidget || openToWidgets.has(channel), (_sender, values) => run(...values));
}

/** Канал окна виджета о самом себе: вызвать его может только такое окно, и узнаёт его main по отправителю. */
export function handleWidget<C extends WidgetChannel>(
  channel: C,
  args: ArgumentSchemas<Channels[C]['args']>,
  run: (sender: WebContents, ...args: Channels[C]['args']) => Result<C>,
): void {
  listen(channel, args, (isWidget) => isWidget, (sender, values) => run(sender, ...values));
}
