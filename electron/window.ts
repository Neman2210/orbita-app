import { join } from 'node:path';
import { BrowserWindow, shell } from 'electron';
import { watchClosing } from './desktop/closing.ts';
import { hidden } from './desktop/env.ts';
import { trackWindow } from './ipc/background.ts';
import { appUrl, isAppUrl } from './origin.ts';
import { sectionEvent } from './shared/bridge.ts';

const isWebUrl = (url: string) => /^https?:\/\//.test(url);

let mainWindow: BrowserWindow | null = null;

/** Главное окно. Остальные окна (виджеты, кампус) создают свои модули. */
export function createWindow(path = '/', { show = true } = {}): BrowserWindow {
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    // Уже 768px включается вид для телефона, а в нём нет полосы, за которую тащат окно.
    minWidth: 800,
    minHeight: 600,
    show: false,
    title: 'Орбита',
    backgroundColor: '#070a08',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#00000000', symbolColor: '#e8ece9', height: 40 },
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webviewTag: false,
      spellcheck: false,
      // Невидимая страница иначе не рисует кадры.
      backgroundThrottling: !hidden,
    },
  });

  const { webContents } = window;
  webContents.setWindowOpenHandler(({ url }) => {
    if (isWebUrl(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  webContents.on('will-navigate', (event) => {
    if (!isAppUrl(event.url)) event.preventDefault();
  });
  const allowed = (permission: string) =>
    permission === 'clipboard-sanitized-write' || permission === 'persistent-storage';
  webContents.session.setPermissionRequestHandler((_contents, permission, allow) => allow(allowed(permission)));
  // Без этой проверки часть разрешений считается выданной без запроса.
  webContents.session.setPermissionCheckHandler((_contents, permission) => allowed(permission));

  // При автозапуске окно ждёт в трее: его покажет showMainWindow.
  if (!hidden && show) window.once('ready-to-show', () => window.show());
  window.on('closed', () => {
    if (mainWindow === window) mainWindow = null;
  });
  watchClosing(window);
  trackWindow(window);
  void window.loadURL(appUrl(path));
  mainWindow = window;
  return window;
}

export const getMainWindow = (): BrowserWindow | null => mainWindow;

/** Поднимает главное окно, при необходимости создаёт его заново, и открывает в нём раздел. */
export function showMainWindow(path?: string): void {
  if (!mainWindow) {
    createWindow(path);
    return;
  }
  if (hidden) {
    if (path) mainWindow.webContents.send(sectionEvent, path);
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  if (path) mainWindow.webContents.send(sectionEvent, path);
}
