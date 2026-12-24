import { spawn, type ChildProcessByStdio } from 'node:child_process';
import { join } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import type { BrowserWindow } from 'electron';
import { helperScript } from './helper.ts';

/**
 * Нажатие снова не активирует окно. Electron при этом отдаёт фокус окну, которое лежит следом, даже если этот виджет
 * фокуса не держал: программа, в которую владелец только что перешёл, потеряла бы его. Невидимое окно он не трогает,
 * поэтому виджет на миг прячется.
 */
export function letGo(window: BrowserWindow): void {
  if (!window.isFocusable()) return;
  const shown = window.isVisible();
  if (shown) window.hide();
  window.setFocusable(false);
  if (shown) window.showInactive();
}

/** `setFocusable(true)` заодно возвращает окно на панель задач. */
export function allowFocus(window: BrowserWindow): void {
  window.setFocusable(true);
  window.setSkipTaskbar(true);
}

const powershell = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const checkEvery = 1_000;
/** Пауза перед новым запуском помощника. Если он падает сразу, она растёт. */
const firstPause = 5_000;
const longestPause = 300_000;
const steadyAfter = 60_000;
/** Сразу после входа в Windows компьютер занят, и помощник запускается несколько секунд. */
const readyWithin = 20_000;

const handleOf = (window: BrowserWindow) => window.getMediaSourceId().split(':')[1] ?? '';

export interface Layer {
  /** Поставить виджеты на рабочий стол. Список окон берётся заново. */
  sink: () => void;
  stop: () => void;
  /** Помощник готов или его не будет. До этого новый виджет оказался бы поверх открытых окон. */
  ready: () => Promise<void>;
}

/**
 * Держит виджеты на рабочем столе под всеми окнами, а после «Показать рабочий стол» над ним. Этим занят помощник
 * (`helper.ts`), здесь его запуск и список окон. Помощник один и работает, только пока есть виджеты.
 *
 * Запасной путь, пока помощника нет: раз в секунду `moveAbove` к последнему известному окну рабочего стола. Он хуже:
 * Electron ставит виджет за соседним окном, а окно более защищённой программы Windows соседом не даёт.
 * Если и номер неизвестен, виджет просто не всплывает: он не активируется, и любое открытое окно его закроет.
 */
export function createLayer(getWindows: () => BrowserWindow[], isNeeded: () => boolean): Layer {
  let helper: ChildProcessByStdio<Writable, Readable, null> | null = null;
  let desktop: string | null = null;
  let pause = firstPause;
  let nextTry = 0;
  let timer: NodeJS.Timeout | undefined;
  let settled = false;
  let waiting: (() => void)[] = [];

  const settle = () => {
    settled = true;
    waiting.forEach((done) => done());
    waiting = [];
  };

  const start = () => {
    const child = spawn(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', helperScript], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    helper = child;
    const startedAt = Date.now();
    let text = '';
    const gone = () => {
      if (helper !== child) return;
      helper = null;
      pause = Date.now() - startedAt > steadyAfter ? firstPause : Math.min(pause * 2, longestPause);
      nextTry = Date.now() + pause;
      console.error('Помощник виджетов остановился, запустится снова');
      settle();
      sink();
    };
    child.on('error', gone);
    child.on('exit', gone);
    // Запись в уже закрытый помощник: о выходе сообщит `exit`.
    child.stdin.on('error', () => undefined);
    child.stdout.setEncoding('utf8').on('data', (part: string) => {
      const lines = (text + part).split(/\r?\n/);
      text = lines.pop() ?? '';
      for (const line of lines) {
        const [kind, value = ''] = line.split(' ');
        if (kind === 'failed') console.error(`Windows не дала переставить виджет, ошибка ${value}`);
        if (kind !== 'desktop' || !/^\d+$/.test(value)) continue;
        desktop = value === '0' ? null : `window:${value}:0`;
        settle();
      }
    });
  };

  const stop = () => {
    clearInterval(timer);
    timer = undefined;
    const old = helper;
    helper = null;
    settled = false;
    old?.stdin.end();
  };

  const moveByElectron = (windows: BrowserWindow[]) => {
    if (!desktop) return;
    let below = desktop;
    try {
      for (const window of windows) {
        window.moveAbove(below);
        below = window.getMediaSourceId();
      }
    } catch {
      // Проводник перезапустился: прежнего окна рабочего стола больше нет.
      desktop = null;
    }
  };

  const sink = () => {
    if (!isNeeded()) {
      stop();
      return;
    }
    if (!helper && Date.now() >= nextTry) start();
    const windows = getWindows();
    if (helper) {
      clearInterval(timer);
      timer = undefined;
      helper.stdin.write(`${[process.pid, ...windows.map(handleOf)].join(' ')}\n`);
      return;
    }
    timer ??= setInterval(sink, checkEvery);
    moveByElectron(windows);
  };

  const ready = () =>
    new Promise<void>((resolve) => {
      if (settled) {
        resolve();
        return;
      }
      waiting.push(resolve);
      setTimeout(resolve, readyWithin);
    });

  return { sink, stop, ready };
}
