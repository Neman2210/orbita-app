import { shell } from 'electron';
import { z } from 'zod';
import type { ActionResult } from '../../src/platform/types.ts';
import { handle } from './guard.ts';

const itemId = z.uuid();
const notImplemented: ActionResult = {
  ok: false,
  reason: 'not-implemented',
  message: 'Запуск программ ещё не подключён.',
};

/** Задача desktop: хранилище путей по id, выбор программы, запуск, автозапуск. */
export function registerLauncher(): void {
  handle('launcher:open-url', [z.url({ protocol: /^https?$/ })], async (url) => {
    await shell.openExternal(url);
    return { ok: true };
  });
  handle('launcher:open-item', [itemId], () => notImplemented);
  handle('launcher:pick-program', [itemId], () => null);
  handle('launcher:list-programs', [], () => []);
  handle('launcher:forget-program', [itemId], () => undefined);
  handle('launcher:get-autostart', [], () => false);
  handle('launcher:set-autostart', [z.boolean()], () => {
    throw new Error('Автозапуск ещё не подключён');
  });
}
