import { campusOrigin, type CampusResponse, type Failure } from '@/platform';

export type SessionProblem =
  /** Сессия истекла: нужен вход. */
  | 'expired'
  /** Сайт поставил в очередь после входа. Не ошибка, повторить позже. */
  | 'queue'
  | 'offline'
  /** Сайт ответил ошибкой или платформа не смогла прочитать ответ. */
  | 'server-error'
  /** Чтение кампуса на этой платформе невозможно. */
  | 'unavailable';

export type SessionCheck =
  | { state: 'valid'; body: string }
  | { state: SessionProblem; status: number | null };

const loginPath = /^(?:\/[a-z]{2})?\/(?:login|auth\/clear)(?:\/|$)/;
const queuePath = /^(?:\/[a-z]{2})?\/__queue(?:\/|$)/;

/** Что на самом деле пришло. Статус 200 ничего не значит, пока не проверен конечный адрес. */
export function checkSession(response: CampusResponse | Failure): SessionCheck {
  if (!response.ok) {
    const { reason } = response;
    if (reason === 'offline' || reason === 'timeout') return { state: 'offline', status: null };
    if (reason === 'unsupported' || reason === 'not-implemented') return { state: 'unavailable', status: null };
    return { state: 'server-error', status: null };
  }
  const { status, finalUrl, body } = response;
  // Без конечного адреса не видно, не страница ли это входа.
  if (!URL.canParse(finalUrl)) return { state: 'server-error', status };
  const { origin, pathname } = new URL(finalUrl);
  // Чужой ответ не разбираем, даже если он похож на страницу кампуса.
  if (origin !== campusOrigin) return { state: 'server-error', status };
  if (queuePath.test(pathname)) return { state: 'queue', status };
  if (status === 401 || loginPath.test(pathname)) return { state: 'expired', status };
  if (status < 200 || status >= 300) return { state: 'server-error', status };
  return { state: 'valid', body };
}
