// @vitest-environment node
import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HttpRequest } from '../../src/platform/types.ts';
import { isPublicAddress } from './address.ts';
import { createHttpClient, type HttpClientOptions } from './client.ts';

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(
    servers.splice(0).map((server) => {
      server.closeAllConnections();
      return new Promise((resolve) => server.close(resolve));
    }),
  );
});

/** Имена публичных сайтов ведут на местный сервер теста, `private.test` на домашний адрес. */
async function setup(listener: RequestListener, overrides: Partial<HttpClientOptions> = {}) {
  const hits: string[] = [];
  const server = createServer((request, response) => {
    hits.push(`${request.method} ${request.headers.host} ${request.url}`);
    listener(request, response);
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const resolve = vi.fn((hostname: string) =>
    Promise.resolve([{ address: hostname === 'private.test' ? '192.168.1.1' : '127.0.0.1', family: 4 }]),
  );
  const client = createHttpClient({
    tls: false,
    port: (server.address() as AddressInfo).port,
    resolve,
    // Местный сервер теста играет роль открытого интернета, всё остальное по настоящим правилам.
    isAllowedAddress: (address) => address === '127.0.0.1' || isPublicAddress(address),
    ...overrides,
  });
  const request = (url: string, extra: Partial<HttpRequest> = {}) =>
    client({ url, method: 'GET', timeoutMs: 3_000, ...extra });
  return { request, hits, resolve };
}

describe('адреса', () => {
  it.each([
    '0.0.0.0', '10.1.2.3', '100.64.0.1', '127.0.0.1', '127.255.255.254', '169.254.169.254', '172.16.0.1',
    '172.31.255.255', '192.168.0.1', '198.18.0.1', '224.0.0.1', '255.255.255.255', '::', '::1',
    '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:8.8.8.8', 'fe80::1', 'fc00::1', 'fd12::1', 'ff02::1',
    '64:ff9b::7f00:1', '2001::1', '2001:db8::1', '2002:7f00:1::', '', 'localhost', 'мусор',
  ])('закрыт: %s', (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });

  it.each(['8.8.8.8', '1.1.1.1', '172.32.0.1', '100.128.0.1', '2606:4700::1111', '2a00:1450:4010::1'])(
    'открыт: %s',
    (address) => {
      expect(isPublicAddress(address)).toBe(true);
    },
  );
});

it('возвращает страницу, статус, адрес и тип', async () => {
  const { request, hits } = await setup((_, response) => {
    response.writeHead(404, { 'content-type': 'text/html; charset=utf-8', 'set-cookie': 'a=1' });
    response.end('<p>Нет такой</p>');
  });
  expect(await request('https://site.test/x?y=1')).toEqual({
    ok: true,
    status: 404,
    finalUrl: 'https://site.test/x?y=1',
    contentType: 'text/html; charset=utf-8',
    body: '<p>Нет такой</p>',
  });
  expect(hits).toEqual(['GET site.test /x?y=1']);
});

it('не хранит и не отправляет cookies', async () => {
  const seen: (string | undefined)[] = [];
  const { request } = await setup((incoming, response) => {
    seen.push(incoming.headers.cookie, incoming.headers.authorization);
    response.writeHead(incoming.url === '/a' ? 302 : 200, { 'set-cookie': 'session=1; Path=/', location: '/b' });
    response.end();
  });
  await request('https://site.test/a');
  await request('https://site.test/b');
  expect(seen).toEqual(Array(6).fill(undefined));
});

it.each([
  ['http', 'http://site.test/'],
  ['file', 'file:///C:/Windows/win.ini'],
  ['javascript', 'javascript:alert(1)'],
  ['ftp', 'ftp://site.test/'],
  ['логин в адресе', 'https://user:pass@site.test/'],
  ['чужой порт', 'https://site.test:22/'],
  ['мусор', 'не адрес'],
  ['местный IPv4', 'https://192.168.0.1/'],
  ['петля числом', 'https://2130706433/'],
  ['петля в 16-ричном виде', 'https://0x7f.1/'],
  ['петля IPv6', 'https://[::1]/'],
  ['IPv4 внутри IPv6', 'https://[::ffff:169.254.169.254]/'],
  ['имя с местным адресом', 'https://private.test/'],
])('не отправляет запрос: %s', async (_name, url) => {
  const { request, hits } = await setup((_, response) => response.end('секрет'), {
    isAllowedAddress: isPublicAddress,
  });
  expect(await request(url)).toMatchObject({ ok: false, reason: 'denied' });
  expect(hits).toEqual([]);
});

it('отклоняет имя, если местный хотя бы один из адресов', async () => {
  const { request, hits } = await setup((_, response) => response.end(), {
    resolve: () =>
      Promise.resolve([
        { address: '127.0.0.1', family: 4 },
        { address: '10.0.0.1', family: 4 },
      ]),
  });
  expect(await request('https://site.test/')).toMatchObject({ reason: 'denied' });
  expect(hits).toEqual([]);
});

it('подмена DNS: соединение идёт на проверенный адрес, имя повторно не разрешается', async () => {
  let calls = 0;
  const { request } = await setup((_, response) => response.end('ок'), {
    resolve: () => Promise.resolve([{ address: ++calls === 1 ? '127.0.0.1' : '192.168.1.1', family: 4 }]),
  });
  expect(await request('https://site.test/')).toMatchObject({ ok: true, body: 'ок' });
  expect(calls).toBe(1);
});

describe('перенаправления', () => {
  it.each([
    'https://private.test/admin',
    'https://192.168.1.1/',
    'https://[::1]/',
    'http://site.test/',
    'file:///C:/Windows/win.ini',
    '//private.test/',
    'https://site.test:22/',
  ])('не идёт на %s', async (location) => {
    const { request, hits } = await setup((_, response) => response.writeHead(302, { location }).end());
    expect(await request('https://site.test/')).toMatchObject({ ok: false, reason: 'denied' });
    expect(hits).toEqual(['GET site.test /']);
  });

  it('идёт по цепочке и сообщает конечный адрес', async () => {
    const { request, hits, resolve } = await setup((incoming, response) => {
      if (incoming.url === '/1') response.writeHead(301, { location: '/2' }).end();
      else if (incoming.url === '/2') response.writeHead(307, { location: 'https://other.test/3' }).end();
      else response.end('конец');
    });
    expect(await request('https://site.test/1')).toMatchObject({ finalUrl: 'https://other.test/3', body: 'конец' });
    expect(hits).toHaveLength(3);
    // Адрес проверяется на каждом шаге, а не только на первом.
    expect(resolve.mock.calls.flat()).toEqual(['site.test', 'site.test', 'other.test']);
  });

  it('останавливает бесконечную цепочку', async () => {
    const { request, hits } = await setup((_, response) => response.writeHead(302, { location: '/' }).end());
    expect(await request('https://site.test/')).toMatchObject({ ok: false, reason: 'failed' });
    expect(hits).toHaveLength(6);
  });

  it('POST после 302 становится GET без тела, после 307 остаётся POST', async () => {
    const bodies: string[] = [];
    const { request } = await setup((incoming, response) => {
      let body = '';
      incoming.on('data', (chunk) => (body += String(chunk)));
      incoming.on('end', () => {
        bodies.push(`${incoming.method} ${incoming.url} ${body} ${incoming.headers['content-type'] ?? '-'}`);
        if (incoming.url === '/302') response.writeHead(302, { location: '/end' });
        if (incoming.url === '/307') response.writeHead(307, { location: '/end' });
        response.end();
      });
    });
    const post = { method: 'POST', body: '{"q":1}', headers: { 'Content-Type': 'application/json' } } as const;
    await request('https://site.test/302', post);
    await request('https://site.test/307', post);
    expect(bodies).toEqual([
      'POST /302 {"q":1} application/json',
      'GET /end  -',
      'POST /307 {"q":1} application/json',
      'POST /end {"q":1} application/json',
    ]);
  });
});

describe('размер', () => {
  const limit = { maxBytes: 1_000 };

  it.each([
    ['заявленный', (response: Parameters<RequestListener>[1]) => response.writeHead(200, { 'content-length': 5_000 }).end('x'.repeat(5_000))],
    ['без длины', (response: Parameters<RequestListener>[1]) => {
      for (let part = 0; part < 50; part++) response.write('x'.repeat(100));
      response.end();
    }],
    ['архив-бомба gzip', (response: Parameters<RequestListener>[1]) =>
      response.writeHead(200, { 'content-encoding': 'gzip' }).end(gzipSync(Buffer.alloc(500_000)))],
    ['архив-бомба brotli', (response: Parameters<RequestListener>[1]) =>
      response.writeHead(200, { 'content-encoding': 'br' }).end(brotliCompressSync(Buffer.alloc(500_000)))],
  ])('слишком большой ответ: %s', async (_name, reply) => {
    const { request } = await setup((_, response) => void reply(response), limit);
    expect(await request('https://site.test/')).toMatchObject({ ok: false, reason: 'too-large' });
  });

  it('распаковывает ответ и понимает кодировки', async () => {
    const cp1251 = Buffer.from([0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2]);
    const { request } = await setup((incoming, response) => {
      if (incoming.url === '/gzip') response.writeHead(200, { 'content-encoding': 'gzip' }).end(gzipSync('Привет'));
      if (incoming.url === '/header') response.writeHead(200, { 'content-type': 'text/html; charset=windows-1251' }).end(cp1251);
      if (incoming.url === '/meta') response.end(Buffer.concat([Buffer.from('<meta charset="windows-1251">'), cp1251]));
      if (incoming.url === '/bad') response.writeHead(200, { 'content-type': 'text/html; charset=net-takoy' }).end('Привет');
    });
    for (const path of ['gzip', 'header', 'meta', 'bad']) {
      const result = await request(`https://site.test/${path}`);
      expect(result.ok && result.body, path).toMatch(/Привет$/);
    }
  });

  it('испорченный архив это ошибка, а не зависание', async () => {
    const { request } = await setup((_, response) => response.writeHead(200, { 'content-encoding': 'gzip' }).end('не архив'));
    expect(await request('https://site.test/')).toMatchObject({ ok: false, reason: 'failed' });
  });
});

describe('время и отмена', () => {
  it.each([
    ['сервер молчит', () => undefined, {}],
    ['тело не заканчивается', (response: Parameters<RequestListener>[1]) => void response.write('начало'), {}],
    ['DNS молчит', () => undefined, { resolve: () => new Promise<never>(() => undefined) }],
  ])('истекает: %s', async (_name, reply, overrides) => {
    const { request } = await setup((_, response) => reply(response), overrides);
    const started = Date.now();
    expect(await request('https://site.test/', { timeoutMs: 200 })).toMatchObject({ ok: false, reason: 'timeout' });
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it('время общее на все перенаправления', async () => {
    const { request } = await setup((_, response) => {
      setTimeout(() => response.writeHead(302, { location: '/' }).end(), 120);
    });
    expect(await request('https://site.test/', { timeoutMs: 300 })).toMatchObject({ reason: 'timeout' });
  });

  it('отмена закрывает соединение', async () => {
    const closed = vi.fn();
    const { request, hits } = await setup((incoming) => incoming.on('close', closed));
    const controller = new AbortController();
    const pending = request('https://site.test/', { signal: controller.signal });
    await vi.waitFor(() => expect(hits).toHaveLength(1));
    controller.abort();
    expect(await pending).toMatchObject({ ok: false, reason: 'cancelled' });
    await vi.waitFor(() => expect(closed).toHaveBeenCalled());
  });

  it('обрыв и неизвестный сайт возвращаются значением', async () => {
    const { request } = await setup((incoming) => incoming.socket.destroy());
    expect(await request('https://site.test/')).toMatchObject({ ok: false, reason: 'failed' });
    const missing = await setup(() => undefined, {
      resolve: () => Promise.reject(Object.assign(new Error('нет'), { code: 'ENOTFOUND' })),
    });
    expect(await missing.request('https://site.test/')).toMatchObject({ reason: 'not-found' });
  });
});
