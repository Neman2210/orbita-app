import { spawn } from 'node:child_process';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { noCampus } from '../noCampus.ts';

/**
 * Отдельный рабочий стол Windows, который на экран не выводится: на нём окна настоящие и видимые, а владелец
 * ничего не видит. Своё окно вместо рабочего стола Проводника («стол») и два обычных окна: «первое» и «второе».
 * Поднять само окно оболочки Windows даёт только Проводнику, поэтому «стол» это соседнее окно со значками,
 * как в Windows 10 и 11 до 24H2.
 * Приложение, запущенное отсюда, и все его помощники живут там же.
 */
const source = String.raw`
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class Spare {
  delegate IntPtr Handler(IntPtr window, uint id, IntPtr a, IntPtr b);
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct Kind { public uint style; public Handler handler; public int c, w; public IntPtr instance, icon, cursor, brush; public string menu, name; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct Startup { public int size; public string a, desktop, title; public int x, y, w, h, cw, ch, fill, flags; public short show, b; public IntPtr c, d, e, f; }
  [StructLayout(LayoutKind.Sequential)] struct Started { public IntPtr process, thread; public int id, threadId; }
  [StructLayout(LayoutKind.Sequential)] struct Message { public IntPtr window; public uint id; public IntPtr a, b; public uint time; public int x, y; }
  [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr CreateDesktop(string name, IntPtr a, IntPtr b, int flags, uint access, IntPtr c);
  [DllImport("user32.dll", SetLastError = true)] static extern bool SetThreadDesktop(IntPtr desktop);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern ushort RegisterClass(ref Kind kind);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr DefWindowProc(IntPtr window, uint id, IntPtr a, IntPtr b);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateWindowEx(int extra, string kind, string title, int style, int x, int y, int w, int h, IntPtr p, IntPtr m, IntPtr i, IntPtr d);
  [DllImport("user32.dll")] static extern IntPtr GetShellWindow();
  [DllImport("user32.dll")] static extern bool SetShellWindow(IntPtr window);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int w, int h, uint flags);
  [DllImport("user32.dll")] static extern IntPtr GetTopWindow(IntPtr window);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr window, uint direction);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr window, uint id, IntPtr a, IntPtr b);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool PostMessage(IntPtr window, uint id, IntPtr a, IntPtr b);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
  [DllImport("user32.dll")] static extern bool DestroyWindow(IntPtr window);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int size);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr window, int index);
  [DllImport("user32.dll")] static extern void NotifyWinEvent(uint type, IntPtr window, int item, int child);
  [DllImport("user32.dll")] static extern bool PeekMessage(out Message message, IntPtr window, uint from, uint to, uint remove);
  [DllImport("user32.dll")] static extern IntPtr DispatchMessage(ref Message message);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool CreateProcess(string app, StringBuilder command, IntPtr a, IntPtr b, bool inherit, uint flags, IntPtr env, string folder, ref Startup startup, out Started started);

  static readonly Handler handler = DefWindowProc;
  static readonly IntPtr Top = IntPtr.Zero, Bottom = new IntPtr(1), Topmost = new IntPtr(-1);
  static IntPtr shell;
  static string place;
  static int live;
  static Dictionary<string, IntPtr> windows = new Dictionary<string, IntPtr>();

  static void Order(IntPtr window, IntPtr after) {
    // Просто наверх Windows пускает только активную программу, а через «поверх всех» всякую.
    if (after == Top) { SetWindowPos(window, Topmost, 0, 0, 0, 0, 0x13); after = new IntPtr(-2); }
    SetWindowPos(window, after, 0, 0, 0, 0, 0x13);
  }
  static IntPtr Create(string title, string kind = "OrbitaSpare") {
    IntPtr window = CreateWindowEx(0x08000000, kind, title, unchecked((int)0x90000000), 0, 0, 3000, 2000, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero);
    windows[title] = window;
    return window;
  }
  static void MakeShell() {
    IntPtr program = CreateWindowEx(0x08000000, "OrbitaSpare", "", unchecked((int)0x80000000), 0, 0, 9, 9, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero);
    if (!SetShellWindow(program)) throw new Exception("SetShellWindow");
    shell = Create("стол", "WorkerW");
    CreateWindowEx(0, "SHELLDLL_DefView", "", 0x50000000, 0, 0, 9, 9, shell, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero);
    Order(shell, Bottom);
  }
  static int Start(string command, string folder) {
    Startup startup = new Startup(); startup.size = Marshal.SizeOf(typeof(Startup)); startup.desktop = "WinSta0\\" + place;
    Started started;
    if (!CreateProcess(null, new StringBuilder(command), IntPtr.Zero, IntPtr.Zero, false, 0x08000000, IntPtr.Zero, folder, ref startup, out started))
      throw new Exception("CreateProcess " + Marshal.GetLastWin32Error());
    return started.id;
  }
  /** Другая программа кладёт своё окно внутрь окна со значками, как Wallpaper Engine. Сама закроется через две минуты. */
  static void StartLive() {
    string text = "Add-Type -AssemblyName System.Windows.Forms; $p = New-Object Windows.Forms.CreateParams; $p.Parent = [IntPtr]" + shell.ToInt64()
      + "; $p.Style = 0x50000000; $p.Width = 1600; $p.Height = 900; $w = New-Object Windows.Forms.NativeWindow; $w.CreateHandle($p);"
      + "$t = New-Object Windows.Forms.Timer; $t.Interval = 120000; $t.add_Tick({ [Environment]::Exit(0) }); $t.Start(); [Windows.Forms.Application]::Run()";
    live = Start("powershell.exe -NoLogo -NoProfile -NonInteractive -EncodedCommand " + Convert.ToBase64String(Encoding.Unicode.GetBytes(text)), null);
  }
  static void StopLive() {
    if (live != 0) try { System.Diagnostics.Process.GetProcessById(live).Kill(); } catch { }
    live = 0;
  }

  /** Следит за порядком окон без пауз и считает, сколько раз первое видели выше второго. */
  static string Watch(string name, string other, int ms) {
    int looks = 0, over = 0;
    System.Diagnostics.Stopwatch clock = System.Diagnostics.Stopwatch.StartNew();
    string last = "";
    while (clock.ElapsedMilliseconds < ms) {
      Message message;
      while (PeekMessage(out message, IntPtr.Zero, 0, 0, 1)) DispatchMessage(ref message);
      string[] seen = Look().Replace("*", "").Split('|');
      int a = Array.IndexOf(seen, name), b = Array.IndexOf(seen, other);
      looks++;
      if (a >= 0 && b >= 0 && a < b) { over++; last = string.Join(">", seen); }
    }
    return looks + "|" + over + "|" + last;
  }

  /** Видимые окна сверху вниз. Звёздочка: поверх всех. */
  static string Look() {
    List<string> seen = new List<string>();
    for (IntPtr window = GetTopWindow(IntPtr.Zero); window != IntPtr.Zero; window = GetWindow(window, 2)) {
      if (!IsWindowVisible(window)) continue;
      StringBuilder title = new StringBuilder(100);
      GetWindowText(window, title, 100);
      if (title.Length > 0) seen.Add(title + ((GetWindowLong(window, -20) & 8) != 0 ? "*" : ""));
    }
    return string.Join("|", seen);
  }

  static IntPtr Find(string name) {
    for (IntPtr window = GetTopWindow(IntPtr.Zero); window != IntPtr.Zero; window = GetWindow(window, 2)) {
      StringBuilder title = new StringBuilder(100);
      GetWindowText(window, title, 100);
      if (IsWindowVisible(window) && title.ToString() == name) return window;
    }
    return IntPtr.Zero;
  }

  static string Do(string command) {
    string[] parts = command.Split(new[] { ' ' }, 2);
    string name = parts.Length > 1 ? parts[1] : "";
    if (parts[0] == "raise") { Order(shell, Top); NotifyWinEvent(3, shell, 0, 0); }
    if (parts[0] == "lower") { Order(shell, Bottom); NotifyWinEvent(3, windows["первое"], 0, 0); }
    if (parts[0] == "press") NotifyWinEvent(3, shell, 0, 0);
    // Стол снова поверх окон, но без сообщения о смене активного: заметить это может только проверка по таймеру.
    if (parts[0] == "cover") Order(shell, Top);
    if (parts[0] == "front") { Order(windows[name], Top); NotifyWinEvent(3, windows[name], 0, 0); }
    if (parts[0] == "topmost") Order(Create(name), Topmost);
    if (parts[0] == "open") { Order(Create(name), Top); NotifyWinEvent(3, windows[name], 0, 0); }
    if (parts[0] == "watch") { string[] names = name.Split(','); return Watch(names[0], names[1], int.Parse(names[2])); }
    // Так Windows спрашивает окно о нажатии мышью. 3 и 4: активировать не надо, порядок окон не изменится.
    if (parts[0] == "touch") { IntPtr window = Find(name); return SendMessage(window, 0x21, window, new IntPtr(0x02010001)).ToString(); }
    // Нажатие на окно, которое берёт фокус: Windows активирует его и ставит выше остальных своего слоя.
    if (parts[0] == "activate") SetForegroundWindow(Find(name));
    // Escape приходит окну так же, как от клавиатуры.
    if (parts[0] == "escape") PostMessage(Find(name), 0x100, new IntPtr(27), new IntPtr(0x00010001));
    if (parts[0] == "close") DestroyWindow(windows[name]);
    if (parts[0] == "live") StartLive();
    if (parts[0] == "still") StopLive();
    if (parts[0] == "restart") { DestroyWindow(GetShellWindow()); DestroyWindow(shell); MakeShell(); }
    return Look();
  }

  public static void Run(string command, string folder) {
    place = "OrbitaTest" + System.Diagnostics.Process.GetCurrentProcess().Id;
    IntPtr desktop = CreateDesktop(place, IntPtr.Zero, IntPtr.Zero, 0, 0x10000000, IntPtr.Zero);
    if (desktop == IntPtr.Zero) throw new Exception("CreateDesktop " + Marshal.GetLastWin32Error());
    BlockingCollection<string> commands = new BlockingCollection<string>();
    Exception failure = null;
    Thread thread = new Thread(delegate() {
      try {
        if (!SetThreadDesktop(desktop)) throw new Exception("SetThreadDesktop " + Marshal.GetLastWin32Error());
        Kind kind = new Kind(); kind.handler = handler; 
        foreach (string one in new[] { "OrbitaSpare", "WorkerW", "SHELLDLL_DefView" }) { kind.name = one; RegisterClass(ref kind); }
        MakeShell(); Create("второе"); Create("первое");
        Console.Out.WriteLine(Start(command, folder)); Console.Out.Flush();
        while (true) {
          Message message;
          while (PeekMessage(out message, IntPtr.Zero, 0, 0, 1)) DispatchMessage(ref message);
          string next;
          if (!commands.TryTake(out next, 1)) continue;
          if (next == null || next == "exit") return;
          Console.Out.WriteLine(Do(next)); Console.Out.Flush();
        }
      } catch (Exception error) { failure = error; commands.CompleteAdding(); }
    });
    thread.IsBackground = true;
    thread.Start();
    new Thread(delegate() { string line; while ((line = Console.In.ReadLine()) != null) commands.Add(line); commands.Add("exit"); }) { IsBackground = true }.Start();
    thread.Join();
    StopLive();
    if (failure != null) throw failure;
  }
}
`;

const script = `
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
Add-Type -TypeDefinition @'
${source}
'@
# Переменные только для приложения: такая LIB сорвала бы Add-Type самого стола.
foreach ($one in (ConvertFrom-Json $env:ORBITA_SPARE_APP_ENV).PSObject.Properties) { Set-Item -LiteralPath "env:$($one.Name)" -Value $one.Value }
[Spare]::Run($env:ORBITA_SPARE_COMMAND, $env:ORBITA_SPARE_FOLDER)`;

export interface SpareDesktop {
  /** Номер процесса приложения. */
  pid: number;
  /** Команда и окна сверху вниз сразу после неё. */
  send: (command: 'look' | 'raise' | 'lower' | 'press' | 'cover' | 'restart' | 'live' | 'still' | `${'front' | 'open' | 'topmost' | 'watch' | 'touch' | 'escape' | 'activate' | 'close'} ${string}`) => Promise<string[]>;
  close: () => Promise<void>;
}

export async function openSpareDesktop(userData: string, args: string[] = [], env: Record<string, string> = {}): Promise<SpareDesktop> {
  const folder = resolve(import.meta.dirname, '../..');
  const electron = join(folder, 'node_modules/electron/dist/electron.exe');
  const inherited = { ...process.env };
  delete inherited.ORBITA_HIDDEN;
  const child = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], {
    windowsHide: true,
    env: {
      ...inherited,
      ORBITA_USER_DATA: userData,
      // Сочетание клавиш у Windows одно на всех: у владельца его не отбираем.
      ORBITA_NO_SHORTCUT: '1',
      ORBITA_WALLPAPER: '',
      ORBITA_SPARE_COMMAND: [electron, noCampus, ...args, '.'].map((part) => `"${part}"`).join(' '),
      ORBITA_SPARE_FOLDER: folder,
      ORBITA_SPARE_APP_ENV: JSON.stringify(env),
    },
  });
  let errors = '';
  child.stderr.setEncoding('utf8').on('data', (text: string) => (errors += text));
  const exited = new Promise<void>((done) => child.on('exit', () => done()));
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const read = async () => {
    const { value, done } = await lines.next();
    if (done) throw new Error(`Отдельный рабочий стол закрылся: ${errors}`);
    return value;
  };
  const pid = Number(await read());
  return {
    pid,
    send: async (command) => {
      child.stdin.write(`${command}\n`);
      return (await read()).split('|');
    },
    close: async () => {
      child.stdin.end();
      await exited;
    },
  };
}
