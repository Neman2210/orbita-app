import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { BrowserWindow } from 'electron';

const run = promisify(execFile);

/**
 * Номер окна рабочего стола. Electron его не сообщает, поэтому один раз спрашиваем Windows через её же PowerShell:
 * `GetShellWindow` только читает. Команда постоянная, снаружи в неё ничего не попадает.
 */
const script = `
$api = Add-Type -PassThru -Namespace Orbita -Name Shell -MemberDefinition '[DllImport("user32.dll")] public static extern System.IntPtr GetShellWindow();'
$api::GetShellWindow().ToInt64()`;

async function findDesktop(): Promise<string | null> {
  try {
    const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true,
      timeout: 15_000,
    });
    const id = stdout.trim();
    return /^[1-9]\d*$/.test(id) ? `window:${id}:0` : null;
  } catch {
    return null;
  }
}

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

const checkEvery = 1_000;
const retryAfter = 30_000;

/**
 * Держит виджеты сразу над рабочим столом, под всеми окнами. Порядок меняет сам Electron (`moveAbove`).
 * После «Показать рабочий стол» Windows поднимает рабочий стол над виджетами, а после перезапуска Проводника
 * у него новый номер. Сообщений об этом нет, поэтому порядок проверяется раз в секунду: это доли миллисекунды.
 * Если номер узнать не удалось, виджет просто не всплывает: он не активируется, и любое открытое окно его закроет.
 */
export function createLayer(getWindows: () => BrowserWindow[]): { sink: () => void; stop: () => void } {
  let desktop: string | null = null;
  let finding = false;
  let nextTry = 0;
  let timer: NodeJS.Timeout | undefined;

  const find = () => {
    if (finding || Date.now() < nextTry) return;
    finding = true;
    void findDesktop().then((id) => {
      finding = false;
      desktop = id;
      nextTry = Date.now() + retryAfter;
      if (id) sink();
    });
  };

  const stop = () => {
    clearInterval(timer);
    timer = undefined;
  };

  const sink = () => {
    const windows = getWindows();
    if (windows.length === 0) {
      stop();
      return;
    }
    timer ??= setInterval(sink, checkEvery);
    if (!desktop) {
      find();
      return;
    }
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

  return { sink, stop };
}
