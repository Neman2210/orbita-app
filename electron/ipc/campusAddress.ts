import { campusOrigin, type CampusResponse, type Failure } from '../../src/platform/types.ts';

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

/** `unknown`: сайт перегружен, поставил в очередь или не ответил. Вход мог состояться, спросить надо ещё раз. */
export type SignInState = 'yes' | 'no' | 'unknown';

export function signInState(answer: CampusResponse | Failure): SignInState {
  if (!answer.ok) return 'unknown';
  if (answer.status === 401 || isSignInUrl(answer.finalUrl)) return 'no';
  return answer.status === 200 && answer.contentType.includes('json') ? 'yes' : 'unknown';
}

/** Куда вёл запрещённый переход. Только имя сайта: в остальном адресе бывают ключи и почта. */
export function siteName(address: string): string {
  const url = URL.canParse(address) ? new URL(address) : null;
  if (!url?.hostname) return 'другую программу';
  if (url.hostname !== new URL(campusOrigin).hostname) return url.hostname;
  return url.protocol === 'https:' ? `${url.host}, непривычный адрес кампуса` : `${url.hostname} без защиты https`;
}
