import { z } from 'zod';
import type { ActionResult } from '../../src/platform/types.ts';
import { handle } from './guard.ts';

const notImplemented: ActionResult = {
  ok: false,
  reason: 'not-implemented',
  message: 'Вход в кампус ещё не подключён.',
};

/** Задача campus: окно входа, раздел `persist:campus`, чтение страниц только GET. */
export function registerCampus(): void {
  handle('campus:open-login', [], () => notImplemented);
  handle('campus:fetch-page', [z.string().regex(/^\/(?!\/)/)], () => ({
    status: 'error',
    message: 'Кампус ещё не подключён.',
  }));
  handle('campus:logout', [], () => notImplemented);
}
