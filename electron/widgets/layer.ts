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

const placedWithin = 1_000;

const handleOf = (window: BrowserWindow) => window.getMediaSourceId().split(':')[1] ?? '';

export interface Layer {
  /** Поставить виджеты на рабочий стол. Список окон берётся заново. */
  sink: () => void;
  /** Окна из последнего списка уже на своих местах. Без ответа ждёт не дольше секунды. */
  placed: () => Promise<void>;
  stop: () => void;
  /** Помощник готов или есть запасной путь. До этого новый виджет оказался бы поверх открытых окон. */
  ready: () => Promise<void>;
  /** Помощник ни разу не назвал рабочий стол и пока не смог: виджетам негде появиться. */
  blocked: () => boolean;
  /** За значками рисует другая программа: на экране не картинка Windows. */
  live: () => boolean;
}

export interface LayerOptions {
  /** `blocked` изменился. */
  onBlocked?: () => void;
  /** Живые обои запустили или закрыли. */
  onLive?: () => void;
  /** Чем запускать помощника. Подменяют только тесты. */
  program?: string | undefined;
}

/**
 * Держит виджеты на рабочем столе под всеми окнами, а после «Показать рабочий стол» над ним. Этим занят помощник
 * (`helper.ts`), здесь его запуск и список окон. Помощник один и работает, только пока есть виджеты.
 *
 * Пока помощник ни разу не назвал рабочий стол, виджеты не показываются (`ready` ждёт): без него новое окно ложится
 * поверх открытых программ, а после «Показать рабочий стол» пропадает. Запуски повторяются с растущей паузой.
 *
 * Запасной путь, когда помощник работал и умер: раз в секунду `moveAbove` к последнему известному окну рабочего стола.
 * Он хуже: Electron ставит виджет за соседним окном, а окно более защищённой программы Windows соседом не даёт.
 */
export function createLayer(getWindows: () => BrowserWindow[], isNeeded: () => boolean, options: LayerOptions = {}): Layer {
  const { onBlocked, onLive, program = powershell } = options;
  let helper: ChildProcessByStdio<Writable, Readable, null> | null = null;
  let desktop: string | null = null;
  let pause = firstPause;
  let nextTry = 0;
  let timer: NodeJS.Timeout | undefined;
  let settled = false;
  let waiting: (() => void)[] = [];
  /** На каждый список помощник отвечает `placed`. */
  let lists = 0;
  let arranging: { left: number; done: () => void }[] = [];
  /** Рабочий стол назван хотя бы раз: значит помощник на этом ПК запускается. */
  let known = false;
  let blocked = false;
  let live = false;
  /** Срок, за который первый помощник должен отозваться. */
  let silence: NodeJS.Timeout | undefined;

  const setBlocked = (next: boolean) => {
    if (blocked === next) return;
    blocked = next;
    onBlocked?.();
  };

  const settle = () => {
    settled = true;
    waiting.forEach((done) => done());
    waiting = [];
  };

  const forgetLists = () => {
    lists = 0;
    arranging.forEach(({ done }) => done());
    arranging = [];
  };

  const failed = (startedAt: number) => {
    helper = null;
    forgetLists();
    clearTimeout(silence);
    pause = Date.now() - startedAt > steadyAfter ? firstPause : Math.min(pause * 2, longestPause);
    nextTry = Date.now() + pause;
    console.error('Помощник виджетов остановился, запустится снова');
    if (known) settle();
    else setBlocked(true);
  };

  const run = () =>
    spawn(program, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', helperScript], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
    });

  const start = () => {
    const startedAt = Date.now();
    let child: ChildProcessByStdio<Writable, Readable, null>;
    try {
      child = run();
    } catch {
      // Часть запретов Windows (политика запуска программ) приходит не событием, а исключением.
      failed(startedAt);
      return;
    }
    helper = child;
    if (!known) silence = setTimeout(() => setBlocked(true), readyWithin);
    let text = '';
    const gone = () => {
      if (helper !== child) return;
      failed(startedAt);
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
        if (kind === 'placed' && helper === child) {
          lists--;
          for (const one of arranging) if (--one.left === 0) one.done();
          arranging = arranging.filter(({ left }) => left > 0);
        }
        // 1400: окно закрыли, пока номер был в пути. Это не отказ.
        if (kind === 'failed' && value !== '1400') console.error(`Windows не дала переставить виджет, ошибка ${value}`);
        if (kind === 'live' && helper === child && live !== (value === '1')) {
          live = !live;
          onLive?.();
        }
        if (kind !== 'desktop' || !/^\d+$/.test(value)) continue;
        desktop = value === '0' ? null : `window:${value}:0`;
        known ||= desktop !== null;
        if (!known) continue;
        clearTimeout(silence);
        setBlocked(false);
        settle();
      }
    });
  };

  const stop = () => {
    clearInterval(timer);
    clearTimeout(silence);
    timer = undefined;
    const old = helper;
    helper = null;
    forgetLists();
    settled = false;
    old?.stdin.end();
  };

  const moveByElectron = (windows: BrowserWindow[]) => {
    if (!desktop) return;
    let below = desktop;
    try {
      // Первый в списке верхний, поэтому снизу вверх.
      for (const window of [...windows].reverse()) {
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
      lists++;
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
      // Помощник уже работал на этом ПК: долго молчащий новый виджет не задерживает.
      if (known) setTimeout(resolve, readyWithin);
    });

  const placed = () =>
    new Promise<void>((resolve) => {
      if (lists === 0) {
        resolve();
        return;
      }
      const limit = setTimeout(resolve, placedWithin);
      arranging.push({ left: lists, done: () => (clearTimeout(limit), resolve()) });
    });

  return { sink, placed, stop, ready, blocked: () => blocked, live: () => live };
}
