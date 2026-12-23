import type { ClientRequest } from 'electron';
import { campusOrigin, type CampusResponse, type Failure, type FailReason } from '../../src/platform/types.ts';
import { isCampusUrl, isSignInUrl } from './campusAddress.ts';

export interface ReaderLimits {
  /** Короче минуты: столько ждёт загрузчик, а он только перестаёт ждать и запрос не закрывает. */
  timeoutMs: number;
  maxBytes: number;
  maxRedirects: number;
}

const defaults: ReaderLimits = { timeoutMs: 45_000, maxBytes: 5 * 1024 * 1024, maxRedirects: 5 };

export const fail = (reason: FailReason, message: string): Failure => ({ ok: false, reason, message });

const timeoutCodes = ['ERR_TIMED_OUT', 'ERR_CONNECTION_TIMED_OUT'];
const offlineCodes = ['ERR_INTERNET_DISCONNECTED', 'ERR_NAME_NOT_RESOLVED', 'ERR_ADDRESS_UNREACHABLE', 'ERR_NETWORK_CHANGED', 'ERR_PROXY_CONNECTION_FAILED'];

/** Причина по коду Chromium. Сам текст ошибки дальше не идёт: в нём бывает адрес. */
export function failureOf(error: string, isOnline: boolean): Failure {
  const code = /ERR_[A-Z_]+/.exec(error)?.[0] ?? '';
  if (!isOnline || offlineCodes.includes(code)) return fail('offline', 'Нет сети.');
  if (timeoutCodes.includes(code)) return fail('timeout', 'Кампус не ответил вовремя.');
  return fail('failed', 'Не удалось прочитать кампус.');
}

export interface CampusReader {
  get(path: string, timeoutMs?: number): Promise<CampusResponse | Failure>;
  /** Обрывает всё, что читается: после выхода ответ прежней сессии не нужен. */
  cancelAll(): void;
}

/**
 * Чтение кампуса: только GET, каждое перенаправление проверяется до перехода. `send` создаёт запрос
 * с сессией кампуса и `redirect: 'manual'`.
 */
export function createCampusReader({
  send,
  isOnline,
  limits: overrides,
}: {
  send: (url: string) => ClientRequest;
  isOnline: () => boolean;
  limits?: Partial<ReaderLimits>;
}): CampusReader {
  const limits = { ...defaults, ...overrides };
  const running = new Set<() => void>();

  const get = (path: string, timeoutMs = limits.timeoutMs) =>
    new Promise<CampusResponse | Failure>((resolve) => {
      let finalUrl = `${campusOrigin}${path}`;
      let hops = 0;
      let isDone = false;
      const request = send(finalUrl);

      const finish = (result: CampusResponse | Failure) => {
        if (isDone) return;
        isDone = true;
        clearTimeout(timer);
        running.delete(cancel);
        resolve(result);
      };
      const stop = (result: CampusResponse | Failure) => {
        finish(result);
        request.abort();
      };
      const cancel = () => stop(fail('cancelled', 'Чтение кампуса остановлено.'));
      const timer = setTimeout(() => stop(fail('timeout', 'Кампус не ответил вовремя.')), timeoutMs);
      running.add(cancel);

      request.on('redirect', (_status, _method, target) => {
        if (isDone) return;
        if (!isCampusUrl(target)) return stop(fail('denied', 'Кампус отправил на чужой адрес, он не открыт.'));
        hops += 1;
        if (hops > limits.maxRedirects) return stop(fail('failed', 'Слишком много перенаправлений.'));
        finalUrl = target;
        // Дальше не идём: `/auth/clear` стёр бы и сессию, которую владелец мог получить, пока шёл этот запрос.
        if (isSignInUrl(target)) return stop({ ok: true, status: 200, finalUrl, contentType: '', body: '' });
        request.followRedirect();
      });
      // Окно с логином и паролем браузера здесь не показывается.
      request.on('login', (_info, answer) => answer());
      request.on('error', (error) => finish(failureOf(error.message, isOnline())));
      request.on('response', (response) => {
        const tooLarge = () => stop(fail('too-large', 'Страница кампуса слишком большая.'));
        const header = (name: string) => [response.headers[name]].flat()[0] ?? '';
        if (Number(header('content-length')) > limits.maxBytes) return tooLarge();
        const chunks: Buffer[] = [];
        let size = 0;
        response.on('data', (chunk) => {
          if (isDone) return;
          size += chunk.length;
          if (size > limits.maxBytes) return tooLarge();
          chunks.push(chunk);
        });
        const broken = () => finish(failureOf('', isOnline()));
        response.on('error', broken);
        response.on('aborted', broken);
        response.on('end', () =>
          finish({
            ok: true,
            status: response.statusCode,
            finalUrl,
            contentType: header('content-type'),
            body: Buffer.concat(chunks).toString('utf8'),
          }),
        );
      });
      request.end();
    });

  return { get, cancelAll: () => [...running].forEach((cancel) => cancel()) };
}
