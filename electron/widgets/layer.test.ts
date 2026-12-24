// @vitest-environment node
import type { BrowserWindow } from 'electron';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const execFile = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ execFile }));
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
const answer = (stdout: string | null) =>
  execFile.mockImplementation((_file, _args, _options, done: (error: Error | null, result?: { stdout: string }) => void) =>
    stdout === null ? done(new Error('нет PowerShell')) : done(null, { stdout }),
  );

beforeEach(() => {
  vi.useFakeTimers();
  execFile.mockReset();
});
afterEach(() => vi.useRealTimers());

it('видимое окно теряет активацию, не трогая чужой фокус', () => {
  const log: string[] = [];
  letGo(fakeWindow('1', log, { focusable: true }));
  expect(log).toEqual(['спрятать', 'без фокуса', 'показать']);
  letGo(fakeWindow('2', log));
  expect(log).toHaveLength(3);
  letGo(fakeWindow('3', log, { visible: false, focusable: true }));
  expect(log.slice(3)).toEqual(['без фокуса']);
});

it('виджеты встают сразу над рабочим столом и держатся там', async () => {
  answer('65552\r\n');
  const log: string[] = [];
  const windows = [fakeWindow('1', log), fakeWindow('2', log)];
  const layer = createLayer(() => windows);
  layer.sink();
  await vi.advanceTimersByTimeAsync(0);
  expect(log).toEqual(['1 над window:65552:0', '2 над window:1:0']);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(log).toHaveLength(4);
  expect(execFile).toHaveBeenCalledTimes(1);

  // Без виджетов таймера нет.
  windows.length = 0;
  await vi.advanceTimersByTimeAsync(1_000);
  expect(vi.getTimerCount()).toBe(0);
});

it('Проводник перезапустился: номер узнаётся заново, без ответа PowerShell не чаще раза в 30 секунд', async () => {
  answer('65552');
  const log: string[] = [];
  const window = fakeWindow('1', log);
  const layer = createLayer(() => [window]);
  layer.sink();
  await vi.advanceTimersByTimeAsync(0);
  window.moveAbove.mockImplementationOnce(() => {
    throw new Error('Invalid media source id');
  });
  answer(null);
  await vi.advanceTimersByTimeAsync(25_000);
  expect(execFile).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(execFile).toHaveBeenCalledTimes(2);
  answer('70000');
  await vi.advanceTimersByTimeAsync(31_000);
  expect(log.at(-1)).toBe('1 над window:70000:0');
  layer.stop();
});
