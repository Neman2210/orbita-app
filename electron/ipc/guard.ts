import { ipcMain, type IpcMainInvokeEvent } from 'electron';
import { z } from 'zod';
import { isAppUrl } from '../origin.ts';
import type { Channel, Channels } from '../shared/bridge.ts';

function isTrusted(event: IpcMainInvokeEvent): boolean {
  const frame = event.senderFrame;
  return frame !== null && frame === event.sender.mainFrame && isAppUrl(frame.url);
}

type ArgumentSchemas<A extends readonly unknown[]> = { [I in keyof A]: z.ZodType<A[I]> };

/**
 * Единственный способ добавить обработчик IPC: отправитель и аргументы проверяются всегда.
 *
 *   handle('secrets:get', [z.string().max(100)], (key) => read(key));
 */
export function handle<C extends Channel>(
  channel: C,
  args: ArgumentSchemas<Channels[C]['args']>,
  run: (...args: Channels[C]['args']) => Channels[C]['result'] | Promise<Channels[C]['result']>,
): void {
  const schema = z.tuple(args as unknown as [z.ZodType]);
  ipcMain.handle(channel, async (event, ...received: unknown[]) => {
    if (!isTrusted(event)) throw new Error('Отправитель не разрешён');
    const parsed = schema.safeParse(received);
    if (!parsed.success) throw new Error(`Неверные аргументы ${channel}`);
    return run(...(parsed.data as unknown as Channels[C]['args']));
  });
}
