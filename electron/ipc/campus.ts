import { app, net, session as sessions, type Session } from 'electron';
import { z } from 'zod';
import { getMainWindow } from '../window.ts';
import { isReadablePath, sessionProbePath } from './campusAddress.ts';
import { createCampusLogin } from './campusLogin.ts';
import { createCampusReader, fail } from './campusReader.ts';
import { handle } from './guard.ts';

/** Автотесты работают в невидимых окнах. */
const hidden = !app.isPackaged && process.env.ORBITA_HIDDEN === '1';
const probeTimeout = 15_000;

let prepared: Session | null = null;

/** Отдельное хранилище: cookies кампуса не видны ни приложению, ни запросам к другим сайтам. */
function campusSession(): Session {
  if (prepared) return prepared;
  const session = sessions.fromPartition('persist:campus');
  session.setPermissionRequestHandler((_contents, _permission, allow) => allow(false));
  session.setPermissionCheckHandler(() => false);
  session.setDevicePermissionHandler(() => false);
  session.on('will-download', (event) => event.preventDefault());
  prepared = session;
  return session;
}

/** Вход, чтение и выход. Правила: docs/ARCHITECTURE.md и docs/CAMPUS.md. Содержимое ответов нигде не пишется. */
export function registerCampus(): void {
  const isOnline = () => net.isOnline();
  const reader = createCampusReader({
    isOnline,
    send: (url) =>
      net.request({ method: 'GET', url, session: campusSession(), credentials: 'include', redirect: 'manual', cache: 'no-store' }),
  });
  const login = createCampusLogin({
    session: campusSession,
    parent: getMainWindow,
    hidden,
    isOnline,
    isSignedIn: async () => {
      const answer = await reader.get(sessionProbePath, probeTimeout);
      const isValid = answer.ok && answer.status === 200 && answer.contentType.includes('json');
      // Иначе cookies лежали бы в памяти до полуминуты, и сбой сразу после входа их бы потерял.
      if (isValid) await campusSession().cookies.flushStore();
      return isValid;
    },
  });

  handle('campus:open-login', [], () => login.open());
  handle('campus:get', [z.string().max(200).refine(isReadablePath)], (path) => reader.get(path));
  handle('campus:logout', [], async () => {
    login.close();
    reader.cancelAll();
    const session = campusSession();
    try {
      await Promise.all([session.clearStorageData(), session.clearCache(), session.clearAuthCache()]);
      await session.cookies.flushStore();
      return { ok: true };
    } catch {
      return fail('failed', 'Не удалось удалить сессию кампуса. Попробуй ещё раз.');
    }
  });
}
