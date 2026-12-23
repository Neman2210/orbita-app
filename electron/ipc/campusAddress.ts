import { campusOrigin } from '../../src/platform/types.ts';

/**
 * Всё, что приложение читает у кампуса: список из docs/CAMPUS.md. Остальные адреса сайта, в том числе
 * изменяющие данные, из интерфейса недоступны.
 */
const pages = /^\/ru(?:\/(?:assignments|grades|schedule|attendance|exams))?$/;
const api = /^\/api\/notifications(?:\/count|\?lang=ru&limit=\d{1,3}(?:&before=\d{1,20})?)$/;

export const isReadablePath = (path: string): boolean => pages.test(path) || api.test(path);

/** Есть ли сессия: 200 с ней и 401 без неё. */
export const sessionProbePath = '/api/notifications/count';

function parse(address: string): URL | null {
  if (!URL.canParse(address)) return null;
  const url = new URL(address);
  // У `blob:https://…` источник тот же, а адрес с логином умеет выглядеть чужим.
  return url.protocol === 'https:' && url.origin === campusOrigin && !url.username && !url.password ? url : null;
}

export const isCampusUrl = (address: string): boolean => parse(address) !== null;

const signInPath = /^(?:\/[a-z]{2})?\/(?:login|auth)(?:\/|$)/;
const queuePath = /^(?:\/[a-z]{2})?\/__queue(?:\/|$)/;

/** Страница входа или очистки сессии: запрос, который сюда привёл, сделан без входа. */
export const isSignInUrl = (address: string): boolean => signInPath.test(parse(address)?.pathname ?? '');

/** Страница, на которой владелец мог оказаться после входа. Точный ответ даёт только запрос. */
export const isPastSignIn = (address: string): boolean => {
  const url = parse(address);
  return url !== null && !signInPath.test(url.pathname) && !queuePath.test(url.pathname);
};
