import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, BrowserWindow, Menu, net, protocol } from 'electron';
import { z } from 'zod';
import { autostartFlag, windowsAppId } from './desktop/env.ts';
import { initTray } from './desktop/tray.ts';
import { registerBackground, wallpaperFile, wallpaperPath } from './ipc/background.ts';
import { registerCampus } from './ipc/campus.ts';
import { handle, isWidgetWindow } from './ipc/guard.ts';
import { registerHttp } from './ipc/http.ts';
import { registerLauncher } from './ipc/launcher.ts';
import { registerSecrets } from './ipc/secrets.ts';
import { registerSpeech } from './ipc/speech.ts';
import { appScheme, setDevServer } from './origin.ts';
import { resolveAsset } from './resolveAsset.ts';
import { contentSecurityPolicy } from './shared/csp.ts';
import { glassFile } from './widgets/glass.ts';
import { startWidgets } from './widgets/index.ts';
import { createWindow, getMainWindow, showMainWindow } from './window.ts';

const dist = join(__dirname, '..', 'dist');

if (!app.isPackaged) {
  const { ORBITA_DEV_SERVER, ORBITA_USER_DATA } = process.env;
  if (ORBITA_DEV_SERVER) setDevServer(ORBITA_DEV_SERVER);
  // Отдельный профиль: тесты не трогают данные владельца и не мешают друг другу.
  if (ORBITA_USER_DATA) app.setPath('userData', ORBITA_USER_DATA);
}

// До готовности приложения. Иначе поля даты и времени берут язык Windows: 12/24/2026 и 06:00 PM.
app.commandLine.appendSwitch('lang', 'ru');
app.setAppUserModelId(windowsAppId);

protocol.registerSchemesAsPrivileged([
  { scheme: appScheme, privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true } },
]);

function serveApp(): void {
  protocol.handle(appScheme, async ({ url, method }) => {
    const { pathname } = new URL(url);
    const file = method !== 'GET' ? null : pathname === wallpaperPath ? (wallpaperFile() ?? glassFile()) : resolveAsset(dist, pathname);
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
  app.on('second-instance', (_event, argv) => {
    // Автозапуск при уже открытом приложении окно не поднимает.
    if (!argv.includes(autostartFlag)) showMainWindow();
  });
  app.on('web-contents-created', (_event, contents) => {
    contents.on('will-attach-webview', (event) => event.preventDefault());
  });
  app.on('window-all-closed', () => app.quit());
  // Виджеты сами по себе приложение не держат: закрыли главное окно без трея, значит вышли.
  app.on('browser-window-created', (_event, created) => {
    created.on('closed', () => {
      const rest = BrowserWindow.getAllWindows();
      if (rest.length > 0 && rest.every(isWidgetWindow)) app.quit();
    });
  });

  const startUp = async () => {
    if (app.isPackaged) Menu.setApplicationMenu(null);
    serveApp();
    handle('app:version', [], () => app.getVersion());
    // Только путь внутри приложения и не сам виджет.
    handle('app:open-section', [z.string().max(300).regex(/^\/(?!\/|\\|widget\/)/)], (path) => showMainWindow(path));
    registerLauncher(getMainWindow);
    registerSecrets();
    registerCampus();
    registerHttp();
    registerSpeech(getMainWindow);
    registerBackground(getMainWindow);
    // Сначала настройка: крестик должен работать правильно с первой секунды.
    const hasTray = await initTray(showMainWindow);
    // Второй запуск мог уже открыть окно, пока читались настройки.
    if (!getMainWindow()) createWindow('/', { show: !hasTray || !process.argv.includes(autostartFlag) });
    // Сбой виджетов не мешает приложению открыться.
    await startWidgets(getMainWindow).catch(() => console.error('Виджеты рабочего стола не запустились'));
  };
  app
    .whenReady()
    .then(startUp)
    .catch((error: unknown) => {
      console.error('«Орбита» не запустилась', error);
      // Невидимый процесс не даёт открыть приложение снова.
      if (!getMainWindow()) app.exit(1);
    });
}
