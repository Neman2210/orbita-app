import { lookup } from 'node:dns/promises';
import http, { type IncomingMessage } from 'node:http';
import https from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import type { Failure, FailReason, HttpRequest, HttpResponse } from '../../src/platform/types.ts';
import { isPublicAddress } from './address.ts';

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
const decoders = { gzip: createGunzip, 'x-gzip': createGunzip, br: createBrotliDecompress, deflate: createInflate };

/**
 * Запросы к открытым страницам. Cookies нет вообще, с сессиями приложения и кампуса ничего общего.
 * Имя разрешаем сами, проверяем все адреса и подключаемся ровно к проверенным: сайт не может
 * ответить на проверку публичным адресом, а на соединение домашним. Каждое перенаправление проходит
 * тот же путь заново.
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
    return url;
  }

  async function addressesOf(url: URL) {
    const hostname = url.hostname.replace(/^\[|\]$/g, '');
    const version = isIP(hostname);
    const addresses = version ? [{ address: hostname, family: version }] : await options.resolve(hostname);
    if (addresses.length === 0) throw new HttpFailure('not-found', 'Сайт не найден.');
    // Хватит одного закрытого адреса из нескольких, чтобы не доверять всему ответу.
    if (!addresses.every(({ address }) => options.isAllowedAddress(address))) {
      throw new HttpFailure('denied', 'Адрес ведёт в местную сеть, запрос не отправлен.');
    }
    return addresses;
  }

  async function send(url: URL, { method, headers, body }: HttpRequest, signal: AbortSignal): Promise<IncomingMessage> {
    const addresses = await abortable(addressesOf(url), signal);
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
        },
        resolve,
      );
      request.on('error', reject);
      request.end(body);
    });
  }

  async function read(response: IncomingMessage, signal: AbortSignal): Promise<Buffer> {
    const tooLarge = () =>
      new HttpFailure('too-large', `Страница больше ${Math.round(options.maxBytes / 1024 / 1024)} МБ.`);
    if (Number(response.headers['content-length']) > options.maxBytes) throw tooLarge();

    const encoding = response.headers['content-encoding']?.trim().toLowerCase() ?? 'identity';
    const unpack = encoding === 'identity' ? null : decoders[encoding as keyof typeof decoders];
    if (unpack === undefined) throw new HttpFailure('failed', 'Сайт ответил в неизвестном сжатии.');

    let received = 0;
    response.on('data', (chunk: Buffer) => {
      received += chunk.length;
      if (received > options.maxBytes) response.destroy(tooLarge());
    });
    const stream = unpack ? response.pipe(unpack()) : response;
    // Обрыв исходного потока pipe сам дальше не передаёт.
    if (stream !== response) response.on('error', (error) => stream.destroy(error));
    signal.addEventListener('abort', () => stream.destroy(new Error('aborted')), { once: true });

    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of stream as AsyncIterable<Buffer>) {
      size += chunk.length;
      if (size > options.maxBytes) throw tooLarge();
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }

  return async function request(input: HttpRequest): Promise<HttpResponse | Failure> {
    const timeout = AbortSignal.timeout(input.timeoutMs);
    const signal = input.signal ? AbortSignal.any([timeout, input.signal]) : timeout;
    let response: IncomingMessage | undefined;
    try {
      let url = parseTarget(input.url);
      let current = input;
      for (let hop = 0; ; hop++) {
        signal.throwIfAborted();
        response = await send(url, current, signal);
        const status = response.statusCode ?? 0;
        const { location } = response.headers;
        if (!redirectStatuses.includes(status) || !location) {
          const contentType = response.headers['content-type'] ?? '';
          const body = decode(await read(response, signal), contentType);
          return { ok: true, status, finalUrl: url.href, contentType, body };
        }
        response.destroy();
        if (hop >= options.maxRedirects) throw new HttpFailure('failed', 'Слишком много перенаправлений.');
        url = parseTarget(location, url.href);
        // Как в браузере: после 303, а для POST и после 301 и 302 дальше идёт GET без тела.
        if (status === 303 || (current.method === 'POST' && status < 303)) {
          current = { ...current, method: 'GET', body: undefined, headers: withoutContentType(current.headers) };
        }
      }
    } catch (error) {
      if (input.signal?.aborted) return fail('cancelled', 'Запрос отменён.');
      if (timeout.aborted) return fail('timeout', 'Сайт не ответил вовремя.');
      if (error instanceof HttpFailure) return fail(error.reason, error.message);
      const { code } = error as NodeJS.ErrnoException;
      if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return fail('not-found', 'Сайт не найден.');
      return fail('failed', 'Не удалось загрузить страницу.');
    } finally {
      response?.destroy();
    }
  };
}

const fail = (reason: FailReason, message: string): Failure => ({ ok: false, reason, message });

const withoutContentType = (headers: HttpRequest['headers']) =>
  Object.fromEntries(Object.entries(headers ?? {}).filter(([name]) => name.toLowerCase() !== 'content-type'));

/** DNS-запрос отменить нельзя, но ждать его после отмены незачем. */
function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const stop = () => reject(new Error('aborted'));
    if (signal.aborted) stop();
    signal.addEventListener('abort', stop, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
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
