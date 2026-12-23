import { EventEmitter } from 'node:events';
import type { ClientRequest } from 'electron';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { isCampusUrl, isPastSignIn, isReadablePath, isSignInUrl, signInState, siteName } from './campusAddress.ts';
import { createCampusReader, failureOf } from './campusReader.ts';

const origin = 'https://campus.example.edu';

class FakeRequest extends EventEmitter {
  readonly url: string;
  followRedirect = vi.fn();
  abort = vi.fn();
  end = vi.fn();
  constructor(url: string) {
    super();
    this.url = url;
  }
  respond(statusCode: number, headers: Record<string, string>, ...chunks: Buffer[]) {
    const response = Object.assign(new EventEmitter(), { statusCode, headers });
    this.emit('response', response);
    chunks.forEach((chunk) => response.emit('data', chunk));
    return response;
  }
}

function reader(limits = {}, isOnline = true) {
  const sent: FakeRequest[] = [];
  const campus = createCampusReader({
    limits,
    isOnline: () => isOnline,
    send: (url) => {
      const request = new FakeRequest(url);
      sent.push(request);
      return request as unknown as ClientRequest;
    },
  });
  const start = (path = '/ru') => {
    const result = campus.get(path);
    const request = sent.at(-1);
    if (!request) throw new Error('Запрос не создан');
    return { result, request };
  };
  return { start, cancelAll: () => campus.cancelAll() };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

test('читаются только адреса из списка', () => {
  const wanted = [
    '/ru', '/ru/assignments', '/ru/schedule', '/ru/grades', '/ru/attendance',
    '/api/notifications?lang=ru&limit=50', '/api/notifications?lang=ru&limit=50&before=910', '/api/notifications/count',
  ];
  expect(wanted.filter((path) => !isReadablePath(path))).toEqual([]);
  const refused = [
    '/', '/ru/', '/ru/login', '/ru/auth/clear?next=/login', '/ru/assignments/../logout', '/ru/assignments?x=1', '/ru/profile',
    '/api/notifications/read', '/api/notifications', '/api/notifications?lang=ru&limit=50&action=read', '//example.com', '/\\example.com', `${origin}/ru`, '/ru\n',
  ];
  expect(refused.filter(isReadablePath)).toEqual([]);
});

test('чужие и похожие адреса кампусом не считаются', () => {
  expect(isCampusUrl(`${origin}/ru/login`)).toBe(true);
  const strangers = [
    'http://campus.example.edu/', 'https://campus.example.edu.example.com/', 'https://campus.example.edu:8443/', 'https://campus.example.edu@example.com/',
    'https://a:b@campus.example.edu/', `blob:${origin}/1`, 'javascript:alert(1)', 'file:///C:/', 'не адрес',
  ];
  expect(strangers.filter(isCampusUrl)).toEqual([]);
});

test('страница входа, очередь и остальные различаются', () => {
  expect([`${origin}/ru/login`, `${origin}/ru/auth/clear?next=/login`, `${origin}/login`].map(isSignInUrl)).toEqual([true, true, true]);
  expect(isSignInUrl(`${origin}/ru/loginov`)).toBe(false);
  expect(isPastSignIn(`${origin}/ru`)).toBe(true);
  expect([`${origin}/ru/login`, `${origin}/__queue?next=%2Fru`, 'https://example.com/ru'].map(isPastSignIn)).toEqual([false, false, false]);
});

test('ответ о входе: да, нет или пока неизвестно', () => {
  const answer = (status: number, path = '/api/notifications/count', contentType = 'application/json') =>
    signInState({ ok: true, status, finalUrl: `${origin}${path}`, contentType, body: '' });
  expect([answer(200), answer(401), answer(200, '/ru/login', '')]).toEqual(['yes', 'no', 'no']);
  expect([answer(503), answer(429), answer(200, '/__queue', 'text/html')]).toEqual(['unknown', 'unknown', 'unknown']);
  expect(signInState({ ok: false, reason: 'timeout', message: '' })).toBe('unknown');
});

test('запрещённый переход называется именем сайта без остального адреса', () => {
  expect(siteName('https://sso.example.com/auth?token=секрет&email=a@b.kz')).toBe('sso.example.com');
  expect(siteName('http://campus.example.edu/ru')).toBe('campus.example.edu без защиты https');
  expect(siteName('https://campus.example.edu:444/ru')).toBe('campus.example.edu:444, непривычный адрес кампуса');
  expect(siteName('mailto:a@b.kz')).toBe('другую программу');
});

test('отдаёт адрес после перенаправлений и текст, разрезанный посреди буквы', async () => {
  const { start } = reader();
  const { result, request } = start();
  request.emit('redirect', 307, 'GET', `${origin}/ru/home`, {});
  expect(request.followRedirect).toHaveBeenCalledOnce();
  const bytes = Buffer.from('Ғарыш');
  request.respond(200, { 'content-type': 'text/html' }, bytes.subarray(0, 3), bytes.subarray(3)).emit('end');
  expect(await result).toEqual({ ok: true, status: 200, finalUrl: `${origin}/ru/home`, contentType: 'text/html', body: 'Ғарыш' });
});

test('чужой адрес после перенаправления отклоняется до перехода', async () => {
  const { start } = reader();
  const { result, request } = start();
  request.emit('redirect', 302, 'GET', 'https://example.com/ru', {});
  expect(await result).toMatchObject({ ok: false, reason: 'denied' });
  expect(request.followRedirect).not.toHaveBeenCalled();
  expect(request.abort).toHaveBeenCalled();
});

test('истёкшая сессия: адрес очистки виден, но сам он не запрашивается', async () => {
  const { start } = reader();
  const { result, request } = start();
  request.emit('redirect', 307, 'GET', `${origin}/ru/auth/clear?next=/login`, {});
  expect(await result).toMatchObject({ ok: true, finalUrl: `${origin}/ru/auth/clear?next=/login`, body: '' });
  expect(request.followRedirect).not.toHaveBeenCalled();
});

test('бесконечные перенаправления останавливаются', async () => {
  const { start } = reader({ maxRedirects: 2 });
  const { result, request } = start();
  for (let hop = 0; hop < 3; hop++) request.emit('redirect', 302, 'GET', `${origin}/ru`, {});
  expect(await result).toMatchObject({ ok: false, reason: 'failed' });
});

test('срок короче минуты, и после него запрос закрыт', async () => {
  const { start } = reader();
  const { result, request } = start();
  request.respond(200, {}, Buffer.from('начало'));
  await vi.advanceTimersByTimeAsync(45_000);
  expect(await result).toMatchObject({ ok: false, reason: 'timeout' });
  expect(request.abort).toHaveBeenCalled();
});

test('размер ограничен и по заголовку, и по полученному', async () => {
  const { start } = reader({ maxBytes: 10 });
  const declared = start();
  declared.request.respond(200, { 'content-length': '11' });
  expect(await declared.result).toMatchObject({ reason: 'too-large' });
  const actual = start();
  actual.request.respond(200, {}, Buffer.alloc(6), Buffer.alloc(6));
  expect(await actual.result).toMatchObject({ reason: 'too-large' });
});

test('нет сети, долгий ответ и сбой различаются, адрес в сообщение не попадает', async () => {
  expect(failureOf('net::ERR_INTERNET_DISCONNECTED', true).reason).toBe('offline');
  expect(failureOf('net::ERR_NAME_NOT_RESOLVED', true).reason).toBe('offline');
  expect(failureOf('net::ERR_CONNECTION_RESET', false).reason).toBe('offline');
  expect(failureOf('net::ERR_CONNECTION_TIMED_OUT', true).reason).toBe('timeout');
  const { start } = reader();
  const { result, request } = start();
  request.emit('error', new Error(`net::ERR_FAILED ${origin}/ru?token=1`));
  expect(await result).toEqual({ ok: false, reason: 'failed', message: 'Не удалось прочитать кампус.' });
});

test('выход обрывает чтение', async () => {
  const { start, cancelAll } = reader();
  const { result, request } = start();
  cancelAll();
  expect(await result).toMatchObject({ ok: false, reason: 'cancelled' });
  expect(request.abort).toHaveBeenCalled();
});
