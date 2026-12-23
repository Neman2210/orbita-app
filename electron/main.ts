import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, Menu, net, protocol } from 'electron';
import { z } from 'zod';
import { registerBackground, wallpaperFile, wallpaperPath } from './ipc/background.ts';
import { registerCampus } from './ipc/campus.ts';
import { handle } from './ipc/guard.ts';
import { registerHttp } from './ipc/http.ts';
import { registerLauncher } from './ipc/launcher.ts';
import { registerSecrets } from './ipc/secrets.ts';
import { appScheme, setDevServer } from './origin.ts';
import { resolveAsset } from './resolveAsset.ts';
import { contentSecurityPolicy } from './shared/csp.ts';
import { createWindow, getMainWindow, showMainWindow } from './window.ts';

const dist = join(__dirname, '..', 'dist');

if (!app.isPackaged) {
  const { ORBITA_DEV_SERVER, ORBITA_USER_DATA } = process.env;
  if (ORBITA_DEV_SERVER) setDevServer(ORBITA_DEV_SERVER);
  // Отдельный профиль: тесты не трогают данные владельца и не мешают друг другу.
  if (ORBITA_USER_DATA) app.setPath('userData', ORBITA_USER_DATA);
}

protocol.registerSchemesAsPrivileged([
  { scheme: appScheme, privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true } },
]);

function serveApp(): void {
  protocol.handle(appScheme, async ({ url, method }) => {
    const { pathname } = new URL(url);
    const file = method !== 'GET' ? null : pathname === wallpaperPath ? wallpaperFile() : resolveAsset(dist, pathname);
    if (!file) return new Response(null, { status: 404 });
    try {
      const response = await net.fetch(pathToFileURL(file).toString());
      const headers = new Headers(response.headers);
      headers.set('Content-Security-Policy', `${contentSecurityPolicy}; frame-ancestors 'none'`);
      // У копии обоев Windows нет расширения, тип картинки браузер определяет сам.
      if (pathname !== wallpaperPath) headers.set('X-Content-Type-Options', 'nosniff');
      return new Response(response.body, { status: response.status, headers });
    } catch {
      return new Response(null, { status: 404 });
    }
  });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => showMainWindow());
  app.on('web-contents-created', (_event, contents) => {
    contents.on('will-attach-webview', (event) => event.preventDefault());
  });
  app.on('window-all-closed', () => app.quit());

  void app.whenReady().then(() => {
    if (app.isPackaged) Menu.setApplicationMenu(null);
    serveApp();
    handle('app:version', [], () => app.getVersion());
    // Только путь внутри приложения и не сам виджет.
    handle('app:open-section', [z.string().max(300).regex(/^\/(?!\/|\\|widget\/)/)], (path) => showMainWindow(path));
    registerLauncher();
    registerSecrets();
    registerCampus();
    registerHttp();
    registerBackground(getMainWindow);
    createWindow();
  });
}
