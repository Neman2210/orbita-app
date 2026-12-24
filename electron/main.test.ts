// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const app = vi.hoisted(() => ({
  isPackaged: true,
  commandLine: { appendSwitch: vi.fn() },
  setAppUserModelId: vi.fn(),
  requestSingleInstanceLock: () => true,
  whenReady: () => Promise.resolve(),
  on: vi.fn(),
  quit: vi.fn(),
  exit: vi.fn(),
  getPath: () => 'C:\\нет-такой-папки',
  getLoginItemSettings: () => ({ openAtLogin: false, launchItems: [] }),
}));
const createWindow = vi.hoisted(() => vi.fn());
const icon = vi.hoisted(() => ({ broken: false }));

vi.mock('electron', () => ({
  app,
  BrowserWindow: {},
  dialog: {},
  net: {},
  protocol: { registerSchemesAsPrivileged: vi.fn(), handle: vi.fn() },
  Menu: { setApplicationMenu: vi.fn(), buildFromTemplate: () => ({}) },
  nativeImage: { createFromPath: () => ({ resize: () => ({}) }) },
  Tray: class {
    constructor() {
      if (icon.broken) throw new Error('нет места для значка');
    }
    setToolTip() {}
    setContextMenu() {}
    on() {}
  },
}));
vi.mock('./window.ts', () => ({ createWindow, getMainWindow: () => null, showMainWindow: vi.fn() }));
vi.mock('./ipc/guard.ts', () => ({ handle: vi.fn(), isWidgetWindow: vi.fn() }));
vi.mock('./ipc/background.ts', () => ({ registerBackground: vi.fn(), wallpaperFile: vi.fn(), wallpaperPath: '/' }));
vi.mock('./widgets/glass.ts', () => ({ glassFile: vi.fn() }));
vi.mock('./widgets/index.ts', () => ({ startWidgets: () => Promise.resolve() }));
vi.mock('./ipc/campus.ts', () => ({ registerCampus: vi.fn() }));
vi.mock('./ipc/http.ts', () => ({ registerHttp: vi.fn() }));
vi.mock('./ipc/launcher.ts', () => ({ registerLauncher: vi.fn() }));
vi.mock('./ipc/secrets.ts', () => ({ registerSecrets: vi.fn() }));
vi.mock('./ipc/speech.ts', () => ({ registerSpeech: vi.fn() }));

const argv = process.argv;
beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  process.argv = argv;
  icon.broken = false;
  vi.restoreAllMocks();
});

it('при автозапуске окно ждёт в трее, а без значка показывается', async () => {
  process.argv = ['Орбита.exe', '--autostart'];
  await import('./main.ts');
  await vi.waitFor(() => expect(createWindow).toHaveBeenCalledExactlyOnceWith('/', { show: false }));

  createWindow.mockClear();
  vi.resetModules();
  icon.broken = true;
  await import('./main.ts');
  await vi.waitFor(() => expect(createWindow).toHaveBeenCalledExactlyOnceWith('/', { show: true }));
});

it('сбой запуска не оставляет невидимый процесс', async () => {
  createWindow.mockImplementationOnce(() => {
    throw new Error('окно не создалось');
  });
  await import('./main.ts');
  await vi.waitFor(() => expect(app.exit).toHaveBeenCalledExactlyOnceWith(1));
});
