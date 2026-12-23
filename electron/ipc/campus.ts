import { z } from 'zod';
import { campusOrigin, type Failure } from '../../src/platform/types.ts';
import { handle } from './guard.ts';

const notImplemented: Failure = {
  ok: false,
  reason: 'not-implemented',
  message: 'Вход в кампус ещё не подключён.',
};

/** Путь не должен уводить с сайта: `//host`, `/\host` и полные адреса отклоняются. */
const campusPath = z
  .string()
  .max(500)
  .startsWith('/')
  .refine((path) => URL.canParse(path, campusOrigin) && new URL(path, campusOrigin).origin === campusOrigin);

/** Задача campus: окно входа, раздел `persist:campus`, чтение только GET (docs/CAMPUS.md). */
export function registerCampus(): void {
  handle('campus:open-login', [], () => notImplemented);
  handle('campus:get', [campusPath], () => notImplemented);
  handle('campus:logout', [], () => notImplemented);
}
