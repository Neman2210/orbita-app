import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { setPlatformForTests } from '@/platform';
import { webPlatform } from '@/platform/web';
import { askClaude } from './claude';
import { deleteKey, saveKey } from './keys';

/** Выдуманный ключ: настоящих в тестах нет. */
const fakeKey = 'test-key-not-real';
const clock = { today: '2026-12-24', minutes: 844 };
const phrase = [{ from: 'me' as const, text: 'что-то сложное' }];
const network = vi.fn<typeof fetch>();
const written: unknown[] = [];

beforeEach(async () => {
  setPlatformForTests(webPlatform);
  network.mockReset();
  written.length = 0;
  vi.stubGlobal('fetch', network);
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) vi.spyOn(console, method).mockImplementation((...parts) => void written.push(...parts));
  await saveKey(fakeKey);
});
afterEach(async () => {
  await deleteKey();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  setPlatformForTests(undefined);
  expect(written).toEqual([]);
});

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } }));
const reply = (content: unknown, stop = 'end_turn') => ({
  id: 'msg_test',
  type: 'message',
  role: 'assistant',
  model: 'claude-haiku-5-5',
  content: [{ type: 'thinking', thinking: '', signature: 'x' }, { type: 'text', text: typeof content === 'string' ? content : JSON.stringify(content) }],
  stop_reason: stop,
  stop_sequence: null,
  usage: { input_tokens: 1, output_tokens: 1 },
});
const failure = (type: string) => ({ type: 'error', error: { type, message: 'secret details' } });
const ask = (signal = new AbortController().signal) => askClaude(phrase, clock, signal);
const good = { question: null, actions: [{ kind: 'task', title: 'Врач', date: '2026-12-25', startTime: '10:00', endTime: null, recurrence: null }] };

vi.setConfig({ testTimeout: 30_000 });

it('запрос: нужная модель, только фраза и время, без запрещённых параметров', async () => {
  network.mockImplementation(() => json(reply(good)));
  expect(await ask()).toEqual({ ok: true, ...good });
  expect(network).toHaveBeenCalledTimes(1);
  const [url, init] = network.mock.calls[0] ?? [];
  expect(url).toBe('https://api.anthropic.com/v1/messages');
  const headers = new Headers(init?.headers);
  expect(headers.get('authorization')).toBe(`Bearer ${fakeKey}`);
  expect(headers.get('anthropic-dangerous-direct-browser-access')).toBe('true');
  const body = JSON.parse(init?.body as string) as Record<string, unknown>;
  expect(Object.keys(body).sort()).toEqual(['max_tokens', 'messages', 'model', 'output_config', 'system']);
  expect(body).toMatchObject({ model: 'claude-haiku-5-5', output_config: { effort: 'low', format: { type: 'json_schema' } }, messages: [{ role: 'user', content: 'что-то сложное' }] });
  expect(body.system).toContain('Сейчас четверг, 2026-12-24, 14:04.');
  expect(JSON.stringify(body)).not.toContain(fakeKey);
});

it('без ключа в сеть не ходит', async () => {
  await deleteKey();
  expect(await ask()).toEqual({ ok: false, reason: 'no-key' });
  expect(network).not.toHaveBeenCalled();
});

it.each([
  ['не JSON', 'Конечно! Вот запись'],
  ['незнакомое действие', { question: null, actions: [{ kind: 'delete', table: 'notes' }] }],
  ['лишнее поле', { ...good, actions: [{ ...good.actions[0], id: 'x' }] }],
  ['несуществующая дата', { ...good, actions: [{ ...good.actions[0], date: '2026-02-30' }] }],
  ['несуществующее время', { ...good, actions: [{ ...good.actions[0], startTime: '25:00' }] }],
  ['конец раньше начала', { ...good, actions: [{ ...good.actions[0], endTime: '09:00' }] }],
  ['слишком много записей', { ...good, actions: Array.from({ length: 6 }, () => good.actions[0]) }],
  ['пустой объект', {}],
])('негодный ответ: %s', async (_name, content) => {
  network.mockImplementation(() => json(reply(content)));
  expect(await ask()).toEqual({ ok: false, reason: 'bad-answer' });
});

it.each(['refusal', 'max_tokens', 'schema_enforcement_failed', 'pause_turn'])('stop_reason %s: ответу не верим', async (stop) => {
  network.mockImplementation(() => json(reply(good, stop)));
  expect(await ask()).toEqual({ ok: false, reason: 'bad-answer' });
});

it.each([
  [401, 'authentication_error', 'key'],
  [403, 'permission_error', 'key'],
  [402, 'billing_error', 'limit'],
  [429, 'rate_limit_error', 'limit'],
  [529, 'overloaded_error', 'busy'],
  [400, 'invalid_request_error', 'failed'],
])('ошибка %s %s', async (status, type, reason) => {
  network.mockImplementation(() => json(failure(type), status, { 'retry-after-ms': '1' }));
  expect(await ask()).toEqual({ ok: false, reason });
});

it('нет сети и отмена', async () => {
  network.mockRejectedValue(new TypeError('Failed to fetch'));
  expect(await ask()).toEqual({ ok: false, reason: 'offline' });
  const controller = new AbortController();
  network.mockImplementation((_, init) => new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('', 'AbortError')))));
  const pending = ask(controller.signal);
  setTimeout(() => controller.abort(), 20);
  expect(await pending).toEqual({ ok: false, reason: 'cancelled' });
});

it.each([
  ['сервер просит подождать полчаса', () => json(failure('rate_limit_error'), 429, { 'retry-after': '1800' })],
  ['сервер просит подождать 50 секунд', () => json(failure('overloaded_error'), 529, { 'retry-after': '50' })],
  ['ответа нет', () => new Promise<Response>(() => undefined)],
])('общий срок: %s', async (_name, answer) => {
  await ask(AbortSignal.abort());
  vi.useFakeTimers();
  try {
    network.mockImplementation(answer);
    let result: unknown;
    void ask().then((value) => (result = value));
    await vi.advanceTimersByTimeAsync(26_000);
    expect(['slow', 'limit', 'busy']).toContain((result as { reason?: string } | undefined)?.reason);
  } finally {
    vi.useRealTimers();
  }
});
