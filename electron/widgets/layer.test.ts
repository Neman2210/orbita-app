// @vitest-environment node
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import type { BrowserWindow } from 'electron';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const spawn = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ spawn }));
const { createLayer, letGo } = await import('./layer.ts');

/** Окно, которое записывает, что с ним делали. */
function fakeWindow(id: string, log: string[], { visible = true, focusable = false } = {}) {
  let isFocusable = focusable;
  let isVisible = visible;
  const window = {
    isVisible: () => isVisible,
    isFocusable: () => isFocusable,
    getMediaSourceId: () => `window:${id}:0`,
    moveAbove: vi.fn((below: string) => void log.push(`${id} над ${below}`)),
    hide: () => ((isVisible = false), log.push('спрятать')),
    showInactive: () => ((isVisible = true), log.push('показать')),
    setFocusable: (next: boolean) => ((isFocusable = next), log.push(isVisible ? 'фокус отдан соседу' : 'без фокуса')),
  };
  return window as typeof window & BrowserWindow;
}

/** Помощник без настоящего процесса. */
class FakeHelper extends EventEmitter {
  stdin = new PassThrough();
  stdout = new PassThrough();
  private received = '';
  constructor() {
    super();
    this.stdin.on('data', (part: Buffer) => (this.received += part.toString()));
  }
  /** Списки окон, которые пришли с прошлого раза, без номера процесса. */
  lists() {
    const lines = this.received.split('\n').slice(0, -1);
    this.received = '';
    return lines.map((line) => line.split(' ').slice(1).join(' '));
  }
}
let helpers: FakeHelper[] = [];
const wait = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  helpers = [];
  spawn.mockReset().mockImplementation(() => {
    const helper = new FakeHelper();
    helpers.push(helper);
    return helper;
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('видимое окно теряет активацию, не трогая чужой фокус', () => {
  const log: string[] = [];
  letGo(fakeWindow('1', log, { focusable: true }));
  expect(log).toEqual(['спрятать', 'без фокуса', 'показать']);
  letGo(fakeWindow('2', log));
  expect(log).toHaveLength(3);
  letGo(fakeWindow('3', log, { visible: false, focusable: true }));
  expect(log.slice(3)).toEqual(['без фокуса']);
});

it('помощник один, без окна консоли, получает список окон и уходит вместе с последним виджетом', async () => {
  const windows: BrowserWindow[] = [];
  let needed = false;
  const layer = createLayer(() => windows, () => needed);
  layer.sink();
  expect(helpers).toHaveLength(0);

  needed = true;
  windows.push(fakeWindow('11', []), fakeWindow('12', []));
  layer.sink();
  await wait();
  expect(spawn.mock.calls[0]?.[2]).toMatchObject({ windowsHide: true });
  expect(helpers[0]?.lists()).toEqual(['11 12']);

  // Правка: виджеты есть, но держать внизу нечего.
  windows.length = 0;
  layer.sink();
  await wait();
  expect(helpers[0]?.lists()).toEqual(['']);
  expect(helpers).toHaveLength(1);

  needed = false;
  layer.sink();
  await wait();
  expect(helpers[0]?.stdin.writableEnded).toBe(true);
  helpers[0]?.emit('exit', 0);
  await wait(600_000);
  expect(helpers).toHaveLength(1);
  expect(vi.getTimerCount()).toBe(0);
});

it('виджет показывается, когда помощник готов, а после нового запуска снова ждёт', async () => {
  let needed = true;
  const layer = createLayer(() => [], () => needed);
  const shown = vi.fn();
  layer.sink();
  void layer.ready().then(shown);
  await wait(1_000);
  expect(shown).not.toHaveBeenCalled();
  helpers[0]?.stdout.write('desktop 65');
  helpers[0]?.stdout.write('552\r\n');
  await wait();
  expect(shown).toHaveBeenCalledTimes(1);

  needed = false;
  layer.sink();
  needed = true;
  layer.sink();
  void layer.ready().then(shown);
  await wait(1_000);
  expect(shown).toHaveBeenCalledTimes(1);
  // Помощник не отвечает: виджет всё равно появится.
  await wait(20_000);
  expect(shown).toHaveBeenCalledTimes(2);
  layer.stop();
});

it('помощник упал: запасной путь до нового запуска, паузы растут', async () => {
  const log: string[] = [];
  const window = fakeWindow('1', log);
  const layer = createLayer(() => [window, fakeWindow('2', log)], () => true);
  layer.sink();
  helpers[0]?.stdout.write('desktop 65552\n');
  await wait(1_000);
  expect(log).toEqual([]);

  // Запись в уже закрытый помощник приложение не роняет.
  helpers[0]?.stdin.emit('error', new Error('EPIPE'));
  helpers[0]?.emit('exit', 1);
  helpers[0]?.emit('error', new Error('второе сообщение о том же'));
  // Первый в списке верхний и здесь, и у помощника.
  expect(log).toEqual(['2 над window:65552:0', '1 над window:2:0']);
  await wait(9_000);
  expect(helpers).toHaveLength(1);
  // Проводник перезапустился: старого номера больше нет.
  window.moveAbove.mockImplementationOnce(() => {
    throw new Error('Invalid media source id');
  });
  await wait(2_000);
  expect(helpers).toHaveLength(2);
  await wait();
  expect(helpers[1]?.lists()).toEqual(['1 2']);

  // PowerShell запрещён: попытки всё реже, не чаще раза в пять минут.
  helpers[1]?.emit('error', new Error('ENOENT'));
  await wait(19_000);
  expect(helpers).toHaveLength(2);
  await wait(2_000);
  expect(helpers).toHaveLength(3);
  for (let round = 0; round < 6; round++) {
    helpers.at(-1)?.emit('error', new Error('ENOENT'));
    await wait(302_000);
  }
  expect(helpers).toHaveLength(9);
  layer.stop();
});

it('помощник ни разу не назвал рабочий стол: виджеты ждут сколько угодно, попытки идут, потом появляются', async () => {
  const onBlocked = vi.fn();
  const shown = vi.fn();
  const log: string[] = [];
  const layer = createLayer(() => [fakeWindow('1', log)], () => true, { onBlocked });
  layer.sink();
  void layer.ready().then(shown);
  expect(layer.blocked()).toBe(false);

  // Constrained Language Mode: Add-Type отказывает, PowerShell выходит.
  helpers[0]?.emit('exit', 1);
  await wait();
  expect(layer.blocked()).toBe(true);
  expect(onBlocked).toHaveBeenCalledTimes(1);
  await wait(25_000);
  expect(helpers).toHaveLength(2);
  expect(shown).not.toHaveBeenCalled();
  expect(log).toEqual([]);

  helpers[1]?.emit('error', new Error('ENOENT'));
  await wait(25_000);
  expect(helpers).toHaveLength(3);
  // Номера ещё нет: проводник не запущен.
  helpers[2]?.stdout.write('desktop 0\n');
  await wait();
  expect(shown).not.toHaveBeenCalled();
  helpers[2]?.stdout.write('desktop 65552\n');
  await wait();
  expect(shown).toHaveBeenCalledTimes(1);
  expect(layer.blocked()).toBe(false);
  expect(onBlocked).toHaveBeenCalledTimes(2);

  // Помощник работал и умер: новый виджет не ждёт, дальше запасной путь.
  helpers[2]?.emit('exit', 1);
  void layer.ready().then(shown);
  await wait();
  expect(shown).toHaveBeenCalledTimes(2);
  expect(layer.blocked()).toBe(false);
  expect(log).toEqual(['1 над window:65552:0']);
  layer.stop();
});

it('запуск отклонён исключением: приложение не падает, попытки идут', async () => {
  spawn.mockReset().mockImplementation(() => {
    throw new Error('spawn UNKNOWN');
  });
  const layer = createLayer(() => [], () => true);
  expect(() => layer.sink()).not.toThrow();
  expect(layer.blocked()).toBe(true);
  await wait(11_000);
  expect(spawn).toHaveBeenCalledTimes(2);
  layer.stop();
  expect(vi.getTimerCount()).toBe(0);
});

it('помощник запущен, но молчит дольше 20 секунд: об этом сказано, виджеты ждут', async () => {
  const shown = vi.fn();
  const layer = createLayer(() => [], () => true);
  layer.sink();
  void layer.ready().then(shown);
  await wait(19_000);
  expect(layer.blocked()).toBe(false);
  await wait(2_000);
  expect(layer.blocked()).toBe(true);
  expect(shown).not.toHaveBeenCalled();
  helpers[0]?.stdout.write('desktop 65552\n');
  await wait();
  expect(shown).toHaveBeenCalledTimes(1);
  expect(layer.blocked()).toBe(false);
  layer.stop();
});

it('место в порядке окон: ждёт ответа на последний список, молчание и отказ помощника не держат дольше секунды', async () => {
  const layer = createLayer(() => [], () => true);
  const placed = vi.fn();
  void layer.placed().then(placed);
  await wait();
  expect(placed).toHaveBeenCalledTimes(1);

  layer.sink();
  layer.sink();
  void layer.placed().then(placed);
  helpers[0]?.stdout.write('desktop 65552\nplaced\n');
  await wait();
  expect(placed).toHaveBeenCalledTimes(1);
  helpers[0]?.stdout.write('placed\n');
  await wait();
  expect(placed).toHaveBeenCalledTimes(2);

  layer.sink();
  void layer.placed().then(placed);
  await wait(1_000);
  expect(placed).toHaveBeenCalledTimes(3);
  layer.sink();
  void layer.placed().then(placed);
  helpers[0]?.emit('exit', 1);
  await wait();
  expect(placed).toHaveBeenCalledTimes(4);
  layer.stop();
  await wait(1_000);
  expect(vi.getTimerCount()).toBe(0);
});

it('окно закрыли, пока помощник его ставил: в журнал не пишется, прочие отказы пишутся', async () => {
  const layer = createLayer(() => [], () => true);
  layer.sink();
  helpers[0]?.stdout.write('failed 1400\nfailed 5\n');
  await wait();
  expect(vi.mocked(console.error).mock.calls).toEqual([['Windows не дала переставить виджет, ошибка 5']]);
  layer.stop();
});
