/**
 * Помощник, который держит виджеты на рабочем столе. Electron не умеет ни ставить окно в самый низ, ни узнавать,
 * что владелец показал рабочий стол, а Windows умеет и то и другое. Поэтому рядом работает её же PowerShell.
 *
 * Команда постоянная. На вход приходят строки из чисел: номер процесса «Орбиты» и номера окон, которые надо держать.
 * Чужие окна помощник только читает, двигает лишь окна этого процесса. Закрылся вход или кончился сам процесс, значит
 * «Орбиты» больше нет: помощник сразу выходит, даже если приложение упало.
 *
 * Поднят ли рабочий стол, видно по метке, невидимому окну в самом низу. Обычно рабочий стол ниже неё, а после
 * «Показать рабочий стол» выше: на само нажатие по рабочему столу порядок не меняется. Так же устроен Rainmeter.
 */
const source = String.raw`
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class OrbitaLayer {
  delegate bool Visit(IntPtr window, IntPtr data);
  delegate void Changed(IntPtr hook, uint type, IntPtr window, int item, int child, uint thread, uint time);
  [StructLayout(LayoutKind.Sequential)] struct Message { public IntPtr window; public uint id; public IntPtr a, b; public uint time; public int x, y; }
  [StructLayout(LayoutKind.Sequential)] struct Rect { public int left, top, right, bottom; }

  [DllImport("user32.dll")] static extern IntPtr GetShellWindow();
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr window, uint direction);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string kind, string title);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, Visit visit, IntPtr data);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateWindowEx(int extra, string kind, string title, int style,
    int x, int y, int width, int height, IntPtr parent, IntPtr menu, IntPtr instance, IntPtr data);
  [DllImport("user32.dll", SetLastError = true)] static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int width, int height, uint flags);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr window, int index);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr window, out Rect rect);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
  [DllImport("user32.dll")] static extern IntPtr SetWinEventHook(uint from, uint to, IntPtr module, Changed handler, uint process, uint thread, uint flags);
  [DllImport("user32.dll")] static extern IntPtr SetTimer(IntPtr window, IntPtr id, uint every, IntPtr handler);
  [DllImport("user32.dll")] static extern bool KillTimer(IntPtr window, IntPtr id);
  [DllImport("user32.dll")] static extern int GetMessage(out Message message, IntPtr window, uint from, uint to);
  [DllImport("user32.dll")] static extern bool TranslateMessage(ref Message message);
  [DllImport("user32.dll")] static extern IntPtr DispatchMessage(ref Message message);
  [DllImport("user32.dll")] static extern bool PostThreadMessage(uint thread, uint id, IntPtr a, IntPtr b);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("kernel32.dll")] static extern bool SetProcessWorkingSetSize(IntPtr process, IntPtr least, IntPtr most);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr window, int kind, out int value, int size);

  const uint Below = 2, Over = 3;
  static readonly IntPtr Bottom = new IntPtr(1), Topmost = new IntPtr(-1), NotTopmost = new IntPtr(-2);
  // Размер, место и активное окно не меняются.
  const uint OrderOnly = 0x0001 | 0x0002 | 0x0010 | 0x0200;
  const uint ListMessage = 0x8001, TimerMessage = 0x0113;
  const uint Fast = 15, Raised = 100, Slow = 1000;

  static readonly Changed handler = OnForeground;
  static IntPtr mark, desktop, timer;
  static uint period;
  static bool raised;
  static int hurryUntil, lookedAt;
  static bool? live;
  static volatile IntPtr[] inbox = new IntPtr[0];
  static IntPtr[] widgets = new IntPtr[0];
  static readonly HashSet<IntPtr> refused = new HashSet<IntPtr>();

  static void Say(string line) { Console.Out.WriteLine(line); Console.Out.Flush(); }

  /** Окно со значками рабочего стола. На части сборок оно не само окно оболочки, а её соседнее. */
  static IntPtr FindDesktop() {
    IntPtr shell = GetShellWindow();
    if (shell == IntPtr.Zero || FindWindowEx(shell, IntPtr.Zero, "SHELLDLL_DefView", null) != IntPtr.Zero) return shell;
    IntPtr next = IntPtr.Zero;
    while ((next = FindWindowEx(IntPtr.Zero, next, "WorkerW", null)) != IntPtr.Zero)
      if (FindWindowEx(next, IntPtr.Zero, "SHELLDLL_DefView", null) != IntPtr.Zero) return next;
    return shell;
  }

  /**
   * Живые обои: внутри окон рабочего стола, за значками, лежит большое видимое окно другой программы. Так делают
   * Wallpaper Engine и похожие. Когда обои остановлены или программа закрыта, такого окна нет.
   */
  static bool HasLive() {
    uint own;
    GetWindowThreadProcessId(desktop, out own);
    bool found = false;
    Visit visit = delegate(IntPtr window, IntPtr data) {
      uint process;
      Rect rect;
      GetWindowThreadProcessId(window, out process);
      found = process != 0 && process != own && IsWindowVisible(window) && GetWindowRect(window, out rect)
        && rect.right - rect.left >= 600 && rect.bottom - rect.top >= 400;
      return !found;
    };
    foreach (string kind in new[] { "Progman", "WorkerW" }) {
      IntPtr next = IntPtr.Zero;
      while (!found && (next = FindWindowEx(IntPtr.Zero, next, kind, null)) != IntPtr.Zero) EnumChildWindows(next, visit, IntPtr.Zero);
    }
    return found;
  }

  static void LookForLive() {
    if (live != null && unchecked(Environment.TickCount - lookedAt) < 2000) return;
    lookedAt = Environment.TickCount;
    bool now = HasLive();
    if (live == now) return;
    live = now;
    Say(now ? "live 1" : "live 0");
  }

  /** Лежит ли окно выше другого. Порядок может смениться посреди обхода, поэтому шаги ограничены. */
  static bool IsOver(IntPtr window, IntPtr other) {
    for (int left = 20000; left > 0 && (window = GetWindow(window, Below)) != IntPtr.Zero; left--)
      if (window == other) return true;
    return false;
  }

  /** Чужое окно, которое владелец видит. */
  static bool IsSeen(IntPtr window) {
    if (window == desktop || !IsWindowVisible(window) || IsIconic(window) || Array.IndexOf(widgets, window) >= 0) return false;
    Rect rect;
    if (!GetWindowRect(window, out rect) || rect.right <= rect.left || rect.bottom <= rect.top) return false;
    int cloaked;
    return DwmGetWindowAttribute(window, 14, out cloaked, 4) != 0 || cloaked == 0;
  }

  static bool IsTopmost(IntPtr window) { return (GetWindowLong(window, -20) & 8) != 0; }

  /** Под виджетом есть чужое видимое окно или нет рабочего стола. */
  static bool IsMisplaced(IntPtr window) {
    for (int left = 20000; left > 0 && (window = GetWindow(window, Below)) != IntPtr.Zero; left--) {
      if (window == desktop) return false;
      if (IsSeen(window)) return true;
    }
    return true;
  }

  /** Самое нижнее обычное окно над рабочим столом. Если стол поднят, это окно открыли уже после. */
  static IntPtr LowestOverDesktop() {
    IntPtr window = desktop;
    for (int left = 20000; left > 0 && (window = GetWindow(window, Over)) != IntPtr.Zero && !IsTopmost(window); left--)
      if (IsSeen(window)) return window;
    return IntPtr.Zero;
  }

  static bool Put(IntPtr window, IntPtr after) {
    if (SetWindowPos(window, after, 0, 0, 0, 0, OrderOnly)) { refused.Remove(window); return true; }
    int code = Marshal.GetLastWin32Error();
    if (refused.Add(window)) Say("failed " + code);
    return false;
  }

  static void Lift(IntPtr window) {
    IntPtr opened = LowestOverDesktop();
    if (opened != IntPtr.Zero) { Put(window, opened); return; }
    // Туда и обратно: окно оказывается первым среди обычных, но под панелью задач и меню «Пуск».
    Put(window, Topmost);
    Put(window, NotTopmost);
    // Рабочий стол сам поверх всех: ниже него виджет не виден.
    if (!IsOver(window, desktop)) Put(window, Topmost);
  }

  static void Lower(IntPtr window) {
    Put(window, Bottom);
    // Ниже своего окна оболочки Windows ничего не ставит, а соседнее окно со значками могло остаться выше.
    if (!IsOver(window, desktop)) Lift(window);
  }

  /** Место ищется для первого виджета, остальные встают под него по порядку: свои окна соседями быть могут всегда. */
  static void Arrange() {
    for (int index = 0; index < widgets.Length; index++) {
      if (index > 0) Put(widgets[index], widgets[index - 1]);
      else if (raised) Lift(widgets[0]);
      else Lower(widgets[0]);
    }
  }

  /** Виджеты лежат друг под другом в порядке списка. Соседи обычно рядом, поэтому обход короткий. */
  static bool IsOrdered() {
    for (int index = 1; index < widgets.Length; index++)
      if (!IsOver(widgets[index - 1], widgets[index])) return false;
    return true;
  }

  static bool IsRaised() {
    if (IsOver(mark, desktop)) return false;
    // Рабочий стол мог появиться заново вместе с Проводником: тогда метка встаёт над ним, и он не поднят.
    SetWindowPos(mark, Bottom, 0, 0, 0, 0, OrderOnly);
    return !IsOver(mark, desktop);
  }

  static void Check(bool renew) {
    IntPtr found = FindDesktop();
    bool renamed = found != desktop;
    desktop = found;
    // Раньше имени стола: после него виджеты уже показываются.
    if (desktop != IntPtr.Zero) LookForLive();
    if (renamed) {
      Say("desktop " + desktop.ToInt64());
    }
    if (desktop != IntPtr.Zero) {
      bool before = raised;
      raised = IsRaised();
      if (before && !raised) renew = true;
      // Поверх всех окон виджеты ставит правка. Её не трогаем, пока «Орбита» не пришлёт список заново.
      if (renew || Array.Exists(widgets, delegate(IntPtr one) { return raised ? !IsOver(one, desktop) : !IsTopmost(one) && IsMisplaced(one); }) || !IsOrdered()) Arrange();
    }
    Pace();
  }

  /** Сразу после смены окна проверка частая: Проводник поднимает и опускает рабочий стол чуть позже сообщения. */
  static void Pace() {
    uint next = unchecked(hurryUntil - Environment.TickCount) > 0 ? Fast : raised ? Raised : Slow;
    if (next == period) return;
    if (timer != IntPtr.Zero) KillTimer(IntPtr.Zero, timer);
    timer = SetTimer(IntPtr.Zero, IntPtr.Zero, next, IntPtr.Zero);
    period = next;
  }

  static void OnForeground(IntPtr hook, uint type, IntPtr window, int item, int child, uint thread, uint time) {
    hurryUntil = Environment.TickCount + 700;
    Check(false);
  }

  /** Вторая страховка кроме закрытого входа: ждёт конца самого процесса «Орбиты». */
  static void Follow(uint owner) {
    try { Process.GetProcessById((int)owner).WaitForExit(); } catch { }
    Leave();
  }

  /** Главный поток может ждать ответа от окна «Орбиты», которой уже нет. Поэтому выход безусловный. */
  static void Leave() { Process.GetCurrentProcess().Kill(); }

  static void Listen(uint main) {
    bool following = false;
    try {
      string line;
      while ((line = Console.In.ReadLine()) != null) {
        string[] parts = line.Split(' ');
        uint owner = uint.Parse(parts[0]);
        if (!following) {
          following = true;
          Thread watcher = new Thread(delegate() { Follow(owner); });
          watcher.IsBackground = true;
          watcher.Start();
        }
        List<IntPtr> list = new List<IntPtr>();
        for (int index = 1; index < parts.Length; index++) {
          IntPtr window = new IntPtr(long.Parse(parts[index]));
          uint process;
          GetWindowThreadProcessId(window, out process);
          if (process == owner) list.Add(window);
        }
        inbox = list.ToArray();
        PostThreadMessage(main, ListMessage, IntPtr.Zero, IntPtr.Zero);
      }
    } catch { }
    Leave();
  }

  public static void Run() {
    mark = CreateWindowEx(0x08000080, "Static", "", unchecked((int)0x80000000), 0, 0, 0, 0, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero);
    SetWindowPos(mark, Bottom, 0, 0, 0, 0, OrderOnly);
    SetWinEventHook(3, 3, IntPtr.Zero, handler, 0, 0, 0);
    Check(false);
    uint main = GetCurrentThreadId();
    Thread reader = new Thread(delegate() { Listen(main); });
    reader.IsBackground = true;
    reader.Start();
    // После запуска почти вся память PowerShell уже не нужна, Windows может её забрать.
    GC.Collect();
    SetProcessWorkingSetSize(Process.GetCurrentProcess().Handle, new IntPtr(-1), new IntPtr(-1));
    Message message;
    while (GetMessage(out message, IntPtr.Zero, 0, 0) > 0) {
      if (message.window == IntPtr.Zero && message.id == ListMessage) { widgets = inbox; refused.Clear(); Check(true); Say("placed"); }
      else if (message.window == IntPtr.Zero && message.id == TimerMessage) Check(false);
      else { TranslateMessage(ref message); DispatchMessage(ref message); }
    }
  }
}
`;

/** `-IgnoreWarnings`: чужая переменная LIB с несуществующей папкой даёт предупреждение, а оно сорвало бы запуск. */
export const helperScript = `
$ErrorActionPreference = 'Stop'
Add-Type -IgnoreWarnings -TypeDefinition @'
${source}
'@
[OrbitaLayer]::Run()`;
