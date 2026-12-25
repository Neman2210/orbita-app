import { ipcMain, type BrowserWindow, type IpcMainInvokeEvent, type WebContents } from 'electron';
import { z } from 'zod';
import { isAppUrl } from '../origin.ts';
import type { ButtonChannel, Channel, Channels, WidgetChannel } from '../shared/bridge.ts';

function isTrusted(event: IpcMainInvokeEvent): boolean {
  const frame = event.senderFrame;
  return frame !== null && frame === event.sender.mainFrame && isAppUrl(frame.url);
}

/**
 * Окна виджетов. Помечает их main при создании: адрес страницы для этого не годится,
 * страница может сменить его сама через `history.pushState`.
 */
type Role = 'widget' | 'button';
const roles = new WeakMap<WebContents, Role>();
export const markWidget = (contents: WebContents): void => void roles.set(contents, 'widget');
/** Кнопка «Скрыть виджеты»: умеет только это, общие каналы виджетов ей закрыты. */
export const markHideButton = (contents: WebContents): void => void roles.set(contents, 'button');
export const isWidgetWindow = (window: BrowserWindow): boolean => roles.has(window.webContents);

/** Всё, что виджету можно из общего: открыть ярлык, ссылку и раздел. Новый канал виджетам по умолчанию закрыт. */
const openToWidgets: ReadonlySet<Channel> = new Set(['app:open-section', 'launcher:open-item', 'launcher:open-url']);

type ArgumentSchemas<A extends readonly unknown[]> = { [I in keyof A]: z.ZodType<A[I]> };
type Result<C extends Channel> = Channels[C]['result'] | Promise<Channels[C]['result']>;

function listen<C extends Channel>(
  channel: C,
  args: ArgumentSchemas<Channels[C]['args']>,
  mayCall: (role: Role | undefined) => boolean,
  run: (sender: WebContents, args: Channels[C]['args']) => Result<C>,
): void {
  const schema = z.tuple(args as unknown as [z.ZodType]);
  ipcMain.handle(channel, async (event, ...received: unknown[]) => {
    if (!isTrusted(event) || !mayCall(roles.get(event.sender))) throw new Error('Отправитель не разрешён');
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
export function handle<C extends Exclude<Channel, WidgetChannel | ButtonChannel>>(
  channel: C,
  args: ArgumentSchemas<Channels[C]['args']>,
  run: (...args: Channels[C]['args']) => Result<C>,
): void {
  listen(channel, args, (role) => role === undefined || (role === 'widget' && openToWidgets.has(channel)), (_sender, values) => run(...values));
}

/** Канал окна виджета о самом себе: вызвать его может только такое окно, и узнаёт его main по отправителю. */
export function handleWidget<C extends WidgetChannel>(
  channel: C,
  args: ArgumentSchemas<Channels[C]['args']>,
  run: (sender: WebContents, ...args: Channels[C]['args']) => Result<C>,
): void {
  // Кнопке открыто только чтение: от него зависит её подпись.
  listen(channel, args, (role) => role === 'widget' || (role === 'button' && channel === 'widget:get'), (sender, values) => run(sender, ...values));
}

/** Канал кнопки «Скрыть виджеты». Остальным виджетам он закрыт: скрыть или показать всё может только владелец. */
export function handleHideButton<C extends ButtonChannel>(
  channel: C,
  args: ArgumentSchemas<Channels[C]['args']>,
  run: (...args: Channels[C]['args']) => Result<C>,
): void {
  listen(channel, args, (role) => role === 'button', (_sender, values) => run(...values));
}
