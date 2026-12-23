import { lookup } from 'node:dns/promises';
import http, { type IncomingMessage } from 'node:http';
import https from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import type { Duplex } from 'node:stream';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import {
  campusOrigin,
  type Failure,
  type FailReason,
  type HttpRequest,
  type HttpResponse,
} from '../../src/platform/types.ts';
import { isPublicAddress, isSubstitutedAddress } from './address.ts';

export interface HttpClientOptions {
  /** Все адреса имени. */
  resolve: (hostname: string) => Promise<{ address: string; family: number }[]>;
  isAllowedAddress: (address: string) => boolean;
  /** `false` только в тестах: местный сервер без сертификата. Проверка схемы https при этом остаётся. */
  tls: boolean;
  port: number;
  maxRedirects: number;
  /** Предел и для присланного, и для распакованного: маленький архив может развернуться в гигабайты. */
  maxBytes: number;
}

const defaults: HttpClientOptions = {
  resolve: (hostname) => lookup(hostname, { all: true }),
  isAllowedAddress: isPublicAddress,
  tls: true,
  port: 443,
  maxRedirects: 5,
  maxBytes: 5 * 1024 * 1024,
};

class HttpFailure extends Error {
  readonly reason: FailReason;
  constructor(reason: FailReason, message: string) {
    super(message);
    this.reason = reason;
  }
}

const redirectStatuses = [301, 302, 303, 307, 308];
/** Map, а не объект: имя сжатия присылает сайт, и `constructor` нашёлся бы в любом объекте. */
const decoders = new Map<string, () => Duplex>([
  ['gzip', createGunzip],
  ['x-gzip', createGunzip],
  ['br', createBrotliDecompress],
  ['deflate', createInflate],
]);
const campusHost = new URL(campusOrigin).hostname;
const ignore = () => undefined;

/**
 * Запросы к открытым страницам. Cookies нет вообще, с сессиями приложения и кампуса ничего общего.
 * Имя разрешаем сами, проверяем все адреса и подключаемся ровно к проверенным: сайт не может
 * ответить на проверку публичным адресом, а на соединение домашним. Каждое перенаправление проходит
 * тот же путь заново. Срок общий: DNS, соединение, заголовки, тело и любые странные ответы сервера.
 */
export function createHttpClient(overrides: Partial<HttpClientOptions> = {}) {
  const options = { ...defaults, ...overrides };

  function parseTarget(address: string, base?: string): URL {
    let url: URL;
    try {
      url = new URL(address, base);
    } catch {
      throw new HttpFailure('denied', 'Неверный адрес страницы.');
    }
    if (url.protocol !== 'https:') throw new HttpFailure('denied', 'Разрешены только адреса https.');
    if (url.username || url.password) throw new HttpFailure('denied', 'Адрес с логином запрещён.');
    if (url.port && Number(url.port) !== options.port) throw new HttpFailure('denied', 'Нестандартный порт запрещён.');
    // У кампуса своя сессия и свой список адресов. Точка в конце имени это то же имя.
    if (url.hostname.replace(/\.$/, '') === campusHost) {
      throw new HttpFailure('denied', 'Кампус читается только через раздел «Кампус».');
    }
    return url;
  }

  /** Какие из ответов DNS годятся. Имя могло вернуть и местный, и открытый адрес: местный просто не используем. */
  const isUsable = (address: string) =>
    options.isAllowedAddress(address) || (options.tls && options.port === 443 && isSubstitutedAddress(address));

  async function addressesOf(url: URL) {
    const hostname = url.hostname.replace(/^\[|\]$/g, '');
    const version = isIP(hostname);
    const found = version ? [{ address: hostname, family: version }] : await options.resolve(hostname);
    if (found.length === 0) throw new HttpFailure('not-found', 'Сайт не найден.');
    const usable = found.filter(({ address }) => (version ? options.isAllowedAddress(address) : isUsable(address)));
    if (usable.length === 0) throw new HttpFailure('denied', 'Адрес ведёт в местную сеть, запрос не отправлен.');
    return usable;
  }

  async function send(url: URL, { method, headers, body }: HttpRequest, signal: AbortSignal): Promise<IncomingMessage> {
    const addresses = await addressesOf(url);
    signal.throwIfAborted();
    const pinned: LookupFunction = (_hostname, { all }, callback) => {
      const [first] = addresses;
      if (all) callback(null, addresses);
      else callback(null, first?.address ?? '', first?.family);
    };
    return new Promise((resolve, reject) => {
      const request = (options.tls ? https : http).request(
        {
          method,
          hostname: url.hostname.replace(/^\[|\]$/g, ''),
          port: options.port,
          path: `${url.pathname}${url.search}`,
          headers: {
            'user-agent': 'Mozilla/5.0 (compatible; Orbita/1.0)',
            accept: '*/*',
            ...headers,
            host: url.host,
            'accept-encoding': 'gzip, br, deflate',
            ...(body === undefined ? {} : { 'content-length': Buffer.byteLength(body) }),
          },
          lookup: pinned,
          // Новое соединение на каждый запрос: чужое, уже открытое, не подхватывается.
          agent: false,
          signal,
          // Явно, чтобы переменная NODE_TLS_REJECT_UNAUTHORIZED не могла отключить проверку.
          rejectUnauthorized: true,
        },
        (response) => {
          // Ответ могут бросить на полпути: ошибка потока без слушателя уронила бы весь процесс.
          response.on('error', ignore);
          resolve(response);
        },
      );
      request.on('error', reject);
      // «101 Switching Protocols»: обычного ответа после него не будет.
      request.on('upgrade', (_response, socket) => {
        socket.on('error', ignore);
        socket.destroy();
        reject(new HttpFailure('failed', 'Сайт ответил не страницей.'));
      });
      request.on('close', () => reject(new Error('Соединение закрыто без ответа')));
      request.end(body);
    });
  }

  async function read(response: IncomingMessage, signal: AbortSignal): Promise<Buffer> {
    const tooLarge = () =>
      new HttpFailure('too-large', `Страница больше ${Math.round(options.maxBytes / 1024 / 1024)} МБ.`);
    if (Number(response.headers['content-length']) > options.maxBytes) throw tooLarge();

    const encoding = response.headers['content-encoding']?.trim().toLowerCase() ?? 'identity';
    const unpack = encoding === '' || encoding === 'identity' ? null : decoders.get(encoding);
    if (unpack === undefined) throw new HttpFailure('failed', 'Сайт ответил в неизвестном сжатии.');

    let received = 0;
    response.on('data', (chunk: Buffer) => {
      received += chunk.length;
      if (received > options.maxBytes) response.destroy(tooLarge());
    });
    const stream = unpack ? response.pipe(unpack()) : response;
    // Обрыв исходного потока pipe сам дальше не передаёт.
    if (stream !== response) response.on('error', (error) => stream.destroy(error));
    stream.on('error', ignore);
    signal.addEventListener('abort', () => stream.destroy(), { once: true });

    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of stream as AsyncIterable<Buffer>) {
      size += chunk.length;
      if (size > options.maxBytes) throw tooLarge();
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }

  async function follow(input: HttpRequest, signal: AbortSignal): Promise<HttpResponse> {
    let url = parseTarget(input.url);
    let current = input;
    for (let hop = 0; ; hop++) {
      const response = await send(url, current, signal);
      try {
        const status = response.statusCode ?? 0;
        const { location } = response.headers;
        if (!redirectStatuses.includes(status) || !location) {
          const contentType = response.headers['content-type'] ?? '';
          return { ok: true, status, finalUrl: url.href, contentType, body: decode(await read(response, signal), contentType) };
        }
        if (hop >= options.maxRedirects) throw new HttpFailure('failed', 'Слишком много перенаправлений.');
        url = parseTarget(location, url.href);
        // Как в браузере: после 303, а для POST и после 301 и 302 дальше идёт GET без тела.
        if (status === 303 || (current.method === 'POST' && status < 303)) {
          current = { ...current, method: 'GET', body: undefined, headers: withoutContentType(current.headers) };
        }
      } finally {
        response.destroy();
      }
    }
  }

  return async function request(input: HttpRequest): Promise<HttpResponse | Failure> {
    if (input.signal?.aborted) return fail('cancelled', 'Запрос отменён.');
    // Свой таймер вместо AbortSignal.timeout: тот не держит процесс и может исчезнуть при сборке мусора.
    const controller = new AbortController();
    const { signal } = controller;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, input.timeoutMs);
    const cancel = () => controller.abort();
    input.signal?.addEventListener('abort', cancel, { once: true });
    try {
      // Гонка с отменой: ответ приходит в срок, даже если какой-то шаг не заметил сигнала.
      return await abortable(follow(input, signal), signal);
    } catch (error) {
      if (input.signal?.aborted) return fail('cancelled', 'Запрос отменён.');
      if (timedOut) return fail('timeout', 'Сайт не ответил вовремя.');
      if (error instanceof HttpFailure) return fail(error.reason, error.message);
      const { code } = error as NodeJS.ErrnoException;
      if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return fail('not-found', 'Сайт не найден.');
      return fail('failed', 'Не удалось загрузить страницу.');
    } finally {
      clearTimeout(timer);
      input.signal?.removeEventListener('abort', cancel);
      // Всё, что ещё не закрыто, закрывается вместе с запросом.
      controller.abort();
    }
  };
}

const fail = (reason: FailReason, message: string): Failure => ({ ok: false, reason, message });

const withoutContentType = (headers: HttpRequest['headers']) =>
  Object.fromEntries(Object.entries(headers ?? {}).filter(([name]) => name.toLowerCase() !== 'content-type'));

/** Ждёт результат, но не дольше сигнала. DNS-запрос, например, отменить нельзя, а ждать его уже незачем. */
function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    promise.then(resolve, reject);
  });
}

/** Кодировка из заголовка, иначе из начала документа (`<meta charset>`, `<?xml encoding>`), иначе UTF-8. */
function decode(bytes: Buffer, contentType: string): string {
  const pattern = /(?:charset|encoding)\s*=\s*["']?([\w-]+)/i;
  const label = (pattern.exec(contentType) ?? pattern.exec(bytes.subarray(0, 1024).toString('latin1')))?.[1];
  try {
    return new TextDecoder(label ?? 'utf-8').decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}
