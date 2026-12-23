import { join } from 'node:path';
import { BrowserWindow, shell } from 'electron';
import { isAppUrl, startUrl } from './origin.ts';

const isWebUrl = (url: string) => /^https?:\/\//.test(url);

export function createWindow(): BrowserWindow {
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
  webContents.session.setPermissionRequestHandler((_contents, permission, allow) => {
    allow(permission === 'clipboard-sanitized-write' || permission === 'persistent-storage');
  });

  window.once('ready-to-show', () => window.show());
  void window.loadURL(startUrl());
  return window;
}
