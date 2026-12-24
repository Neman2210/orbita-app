import { spawn, type ChildProcessByStdio } from 'node:child_process';
import { join } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import type { BrowserWindow } from 'electron';
import type { ActionResult, Failure } from '../../src/platform/types.ts';
import { hidden } from '../desktop/env.ts';
import { handle } from './guard.ts';

/**
 * Голосовой ввод Windows (Win+H). Electron не умеет нажимать клавиши для других программ, поэтому, как и у виджетов
 * (`electron/widgets/helper.ts`), к user32 обращается PowerShell. Запуск занимает две-три секунды, поэтому помощник
 * остаётся на случай следующего нажатия и выходит без дела через десять минут или вместе с «Орбитой».
 *
 * Переднее окно помощник проверяет сам, прямо перед нажатием: пока он запускался, владелец мог перейти в другую
 * программу. Все четыре события уходят одним вызовом, чужие нажатия между ними не вклиниваются.
 */
const source = String.raw`
using System;
using System.Runtime.InteropServices;
using System.Threading;

public static class OrbitaVoice {
  [StructLayout(LayoutKind.Sequential)] struct Mouse { public int x, y; public uint data, flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] struct Keyboard { public ushort key, scan; public uint flags, time; public IntPtr extra; }
  // Размер задаёт самая большая часть, мышь: с другим размером Windows ничего не примет.
  [StructLayout(LayoutKind.Explicit)] struct Data { [FieldOffset(0)] public Mouse mouse; [FieldOffset(0)] public Keyboard keyboard; }
  [StructLayout(LayoutKind.Sequential)] struct Input { public uint type; public Data data; }

  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint count, Input[] inputs, int size);

  const ushort Win = 0x5B, H = 0x48;
  const uint Extended = 1, Up = 2;
  // Shift, Ctrl, Alt, обе Win и сама H: с ними получилось бы другое сочетание.
  static readonly int[] Others = { 0x10, 0x11, 0x12, 0x5B, 0x5C, 0x48 };

  static Input Key(ushort key, uint flags) {
    Input input = new Input();
    input.type = 1;
    input.data.keyboard.key = key;
    input.data.keyboard.flags = flags;
    return input;
  }

  static uint Send(params Input[] inputs) { return SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(Input))); }

  static bool IsHeld() { return Array.Exists(Others, delegate(int key) { return (GetAsyncKeyState(key) & 0x8000) != 0; }); }

  /** На вход номер окна, на выход ответ. Вход закрылся: выходим. */
  public static void Run() {
    string line;
    while ((line = Console.In.ReadLine()) != null) { Console.Out.WriteLine(Press(long.Parse(line))); Console.Out.Flush(); }
  }

  static string Press(long window) {
    IntPtr own = new IntPtr(window);
    for (int left = 20; IsHeld(); left--) {
      if (left == 0) return "held";
      Thread.Sleep(50);
    }
    if (own == IntPtr.Zero || GetForegroundWindow() != own) return "foreign";
    uint sent = Send(Key(Win, Extended), Key(H, 0), Key(H, Up), Key(Win, Extended | Up));
    if (sent == 4) return "ok";
    // Приняты не все: нажатое отпускаем в любом случае.
    if (sent > 0) Send(Key(H, Up), Key(Win, Extended | Up));
    return "blocked";
  }
}
`;

export const typingScript = `
$ErrorActionPreference = 'Stop'
Add-Type -IgnoreWarnings -TypeDefinition @'
${source}
'@
[OrbitaVoice]::Run()`;

const powershell = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
/** На занятом ПК помощник запускается несколько секунд. Позже панель голоса уже никто не ждёт. */
const answerWithin = 8_000;
const idleFor = 600_000;

const refuse = (reason: Failure['reason'], message: string): Failure => ({ ok: false, reason, message });
const foreign = refuse('denied', 'Голосовой ввод открывается, только когда окно «Орбиты» впереди. Вернись в него и нажми ещё раз.');
const failed = refuse('failed', 'Не удалось открыть голосовой ввод. Поставь курсор в поле и нажми Win+H.');
const refusals: Partial<Record<string, Failure>> = {
  foreign,
  held: refuse('failed', 'Отпусти клавиши на клавиатуре и нажми ещё раз.'),
  blocked: refuse('failed', 'Windows не дала открыть голосовой ввод. Поставь курсор в поле и нажми Win+H.'),
};

type Helper = ChildProcessByStdio<Writable, Readable, null>;

/** Просит помощника нажать Win+H для этого окна. Одновременно идёт одна просьба, за этим следит `registerSpeech`. */
function createPresser(): (window: BrowserWindow) => Promise<ActionResult> {
  let helper: Helper | null = null;
  let rest: NodeJS.Timeout | undefined;

  const start = (): Helper => {
    const child = spawn(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', typingScript], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    const forget = () => {
      if (helper === child) helper = null;
    };
    child.on('error', forget);
    child.on('exit', forget);
    // Запись в уже закрытый помощник: о выходе сообщит `exit`.
    child.stdin.on('error', () => undefined);
    child.stdout.setEncoding('utf8');
    return child;
  };

  return (window) =>
    new Promise((resolve) => {
      clearTimeout(rest);
      let child: Helper;
      try {
        child = helper ??= start();
      } catch {
        // Часть запретов Windows приходит не событием, а исключением.
        resolve(failed);
        return;
      }
      let text = '';
      const finish = (answer: string | null) => {
        clearTimeout(limit);
        child.stdout.off('data', read);
        child.off('error', gone);
        child.off('exit', gone);
        if (answer === null) {
          // Опоздавший помощник не должен нажать клавиши потом.
          if (helper === child) helper = null;
          child.kill();
        } else {
          rest = setTimeout(() => child.stdin.end(), idleFor);
          rest.unref();
        }
        resolve(answer === 'ok' ? { ok: true } : (refusals[answer ?? ''] ?? failed));
      };
      const read = (part: string) => {
        text += part;
        if (text.includes('\n')) finish(text.trim());
      };
      const gone = () => finish(null);
      const limit = setTimeout(gone, answerWithin);
      child.stdout.on('data', read);
      child.on('error', gone);
      child.on('exit', gone);
      const id = window.getNativeWindowHandle();
      child.stdin.write(`${id.length === 8 ? id.readBigUInt64LE() : id.readUInt32LE()}\n`);
    });
}

/** Нажатия ближе друг к другу считаем одним. */
const sameClick = 1_000;

/** Окно берётся только у main: страница не выбирает, куда уйдёт нажатие. */
export function registerSpeech(getWindow: () => BrowserWindow | null): void {
  const press = createPresser();
  let pending: Promise<ActionResult> | null = null;

  const open = async (): Promise<ActionResult> => {
    if (process.platform !== 'win32') return refuse('unsupported', 'Голосовой ввод есть только в Windows.');
    if (hidden) {
      // Настоящие клавиши попали бы в программу владельца, поэтому тест видит только запись.
      console.warn('Голосовой ввод: просили открыть');
      return { ok: true };
    }
    const window = getWindow();
    return window?.isFocused() ? press(window) : foreign;
  };

  // Второе Win+H закрыло бы панель, поэтому двойное нажатие кнопки это одно открытие. Прогретый помощник отвечает
  // за миллисекунду, быстрее второго нажатия.
  const forget = () => (pending = null);
  const once = async () => {
    const result = await open().catch(() => failed);
    if (result.ok) setTimeout(forget, sameClick);
    else forget();
    return result;
  };
  handle('speech:open-typing', [], () => (pending ??= once()));
}
