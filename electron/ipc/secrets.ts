import { z } from 'zod';
import { handle } from './guard.ts';

const key = z.string().min(1).max(100);

/** Задача desktop: safeStorage. Пока ключи не сохраняются, и интерфейс об этом знает (`isPersistent`). */
export function registerSecrets(): void {
  handle('secrets:is-persistent', [], () => false);
  handle('secrets:get', [key], () => null);
  handle('secrets:set', [key, z.string().max(10_000)], () => {
    throw new Error('Хранилище ключей ещё не подключено');
  });
  handle('secrets:delete', [key], () => undefined);
}
