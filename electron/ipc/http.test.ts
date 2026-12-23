// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import type { z } from 'zod';
import type { HttpRequest } from '../../src/platform/types.ts';

type Handler = (...args: unknown[]) => unknown;
const handlers = vi.hoisted(() => new Map<string, { args: z.ZodType[]; run: Handler }>());
const online = vi.hoisted(() => ({ value: true }));
const client = vi.hoisted(() => vi.fn());

vi.mock('electron', () => ({ net: { isOnline: () => online.value } }));
vi.mock('./guard.ts', () => ({
  handle: (channel: string, args: z.ZodType[], run: Handler) => handlers.set(channel, { args, run }),
}));
vi.mock('../http/client.ts', () => ({ createHttpClient: () => client }));

const { registerHttp } = await import('./http.ts');
const id = 'b3f1c1de-8f0a-4c5e-9d57-0d4a1a2b3c4d';
const input = { url: 'https://site.test/', method: 'GET', timeoutMs: 1_000 };

const call = (channel: string, ...args: unknown[]) => handlers.get(channel)?.run(...args);
const accepts = (value: unknown) => handlers.get('http:request')?.args[1]?.safeParse(value).success;

beforeEach(() => {
  handlers.clear();
  client.mockReset();
  online.value = true;
  registerHttp();
});

it('отмена из окна прерывает запрос в main', async () => {
  client.mockImplementation(
    ({ signal }: HttpRequest) =>
      new Promise((resolve) => signal?.addEventListener('abort', () => resolve({ ok: false, reason: 'cancelled' }))),
  );
  const pending = call('http:request', id, input);
  call('http:cancel', id);
  expect(await pending).toEqual({ ok: false, reason: 'cancelled' });
  // Законченный запрос больше не числится: тот же id снова свободен, отмена ничего не ломает.
  client.mockResolvedValue({ ok: true });
  expect(await call('http:request', id, input)).toEqual({ ok: true });
  expect(() => call('http:cancel', id)).not.toThrow();
});

it('без сети сообщает об этом, а не о пропавшем сайте', async () => {
  client.mockResolvedValue({ ok: false, reason: 'not-found', message: '' });
  expect(await call('http:request', id, input)).toMatchObject({ reason: 'not-found' });
  online.value = false;
  expect(await call('http:request', id, input)).toMatchObject({ reason: 'offline' });
});

it('пропускает только разрешённые заголовки и поля', () => {
  expect(accepts({ ...input, headers: { 'User-Agent': 'x', 'Accept-Language': 'ru' } })).toBe(true);
  expect(accepts({ ...input, method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } })).toBe(true);
  for (const bad of [
    { headers: { Cookie: 'a=1' } },
    { headers: { Authorization: 'x' } },
    { headers: { Host: 'other' } },
    { headers: { Referer: 'a\r\nCookie: b' } },
    { method: 'DELETE' },
    { body: 'тело у GET' },
    { timeoutMs: 600_000 },
    { timeoutMs: 0 },
    { lookup: 'x' },
    { url: `https://site.test/${'x'.repeat(5_000)}` },
  ]) {
    expect(accepts({ ...input, ...bad }), JSON.stringify(bad).slice(0, 60)).toBe(false);
  }
});
