// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import type { BrowserWindow } from 'electron';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const handlers = vi.hoisted(() => new Map<string, () => Promise<unknown>>());
const spawn = vi.hoisted(() => vi.fn());
const env = vi.hoisted(() => ({ hidden: false }));
vi.mock('node:child_process', async (load) => ({ ...(await load<object>()), spawn }));
vi.mock('../desktop/env.ts', () => env);
vi.mock('./guard.ts', () => ({ handle: (channel: string, _args: unknown, run: () => Promise<unknown>) => handlers.set(channel, run) }));

const { registerSpeech, typingScript } = await import('./speech.ts');
const open = (): Promise<unknown> => handlers.get('speech:open-typing')?.() ?? Promise.reject(new Error('Нет канала'));
const handleOf = (value: bigint) => {
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64LE(value);
  return bytes;
};
const window = (isFocused: boolean) => ({ isFocused: () => isFocused, getNativeWindowHandle: () => handleOf(1234n) }) as unknown as BrowserWindow;

/** Помощник без настоящего процесса. */
class FakeHelper extends EventEmitter {
  stdin = new PassThrough();
  stdout = new PassThrough();
  kill = vi.fn();
  received = '';
  constructor() {
    super();
    this.stdin.on('data', (part: Buffer) => (this.received += part.toString()));
  }
}
let helpers: FakeHelper[] = [];
const wait = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

const { platform } = process;
beforeEach(() => {
  env.hidden = false;
  vi.useFakeTimers();
  helpers = [];
  spawn.mockReset().mockImplementation(() => {
    const helper = new FakeHelper();
    helpers.push(helper);
    return helper;
  });
  Object.defineProperty(process, 'platform', { value: 'win32' });
  registerSpeech(() => window(true));
});
afterEach(() => {
  Object.defineProperty(process, 'platform', { value: platform });
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('окно «Орбиты» не впереди или закрыто: помощник даже не запускается', async () => {
  registerSpeech(() => window(false));
  expect(await open()).toMatchObject({ ok: false, reason: 'denied' });
  registerSpeech(() => null);
  expect(await open()).toMatchObject({ ok: false, reason: 'denied' });
  expect(spawn).not.toHaveBeenCalled();
});

it('помощнику уходит номер главного окна, двойное нажатие это одно открытие', async () => {
  const both = [open(), open()];
  await wait();
  expect(helpers[0]?.received).toBe('1234\n');
  // Ответ может прийти по частям.
  helpers[0]?.stdout.write('o');
  helpers[0]?.stdout.write('k\r\n');
  await wait();
  expect(await Promise.all(both)).toEqual([{ ok: true }, { ok: true }]);

  // Помощник уже ответил, но это ещё второй щелчок того же нажатия: клавиши закрыли бы панель.
  await wait(900);
  expect(await open()).toEqual({ ok: true });
  expect(helpers[0]?.received).toBe('1234\n');
  await wait(100);

  // Второй раз запускать его не надо, а без дела он выходит.
  const again = open();
  helpers[0]?.stdout.write('ok\r\n');
  await wait();
  expect(await again).toEqual({ ok: true });
  expect(helpers).toHaveLength(1);
  expect(helpers[0]?.received).toBe('1234\n1234\n');
  await wait(600_000);
  expect(helpers[0]?.stdin.writableEnded).toBe(true);
});

it.each([
  ['foreign', 'denied', 'окно «Орбиты» впереди'],
  ['held', 'failed', 'Отпусти клавиши'],
  ['blocked', 'failed', 'Windows не дала'],
  ['что-то другое', 'failed', 'Win+H'],
])('ответ помощника «%s»: понятный отказ', async (stdout, reason, message) => {
  const pending = open();
  helpers[0]?.stdout.write(`${stdout}\r\n`);
  await wait();
  expect(await pending).toEqual({ ok: false, reason, message: expect.stringContaining(message) as string });
});

it('помощник молчит, упал или не запускается: отказ, следующий раз с новым', async () => {
  const silent = open();
  await wait(8_000);
  expect(await silent).toMatchObject({ ok: false, reason: 'failed' });
  // Иначе клавиши нажались бы, когда их уже не ждут.
  expect(helpers[0]?.kill).toHaveBeenCalledOnce();

  const crashed = open();
  helpers[1]?.emit('exit', 1);
  expect(await crashed).toMatchObject({ ok: false, reason: 'failed' });

  spawn.mockImplementationOnce(() => {
    throw new Error('EPERM');
  });
  expect(await open()).toMatchObject({ ok: false, reason: 'failed' });

  const last = open();
  helpers[2]?.stdout.write('ok\n');
  await wait();
  expect(await last).toEqual({ ok: true });
});

it('скрытый режим только записывает просьбу, другая система отказывает', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  env.hidden = true;
  registerSpeech(() => window(false));
  expect(await open()).toEqual({ ok: true });
  expect(warn).toHaveBeenCalledOnce();
  Object.defineProperty(process, 'platform', { value: 'linux' });
  await wait(1_000);
  expect(await open()).toMatchObject({ reason: 'unsupported' });
  expect(spawn).not.toHaveBeenCalled();
});

// Настоящий помощник, но с номером окна, которого нет: до нажатия дело не доходит.
it.skipIf(platform !== 'win32')('помощник собирается и чужому окну клавиш не шлёт', { timeout: 60_000 }, () => {
  const answers = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', typingScript], {
    input: '1\n0\n', encoding: 'utf8', windowsHide: true,
  });
  expect(answers.trim()).toMatch(/^(?:foreign|held)\r?\n(?:foreign|held)$/);
});
