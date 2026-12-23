import { BrowserWindow, type Session } from 'electron';
import { campusOrigin, type ActionResult } from '../../src/platform/types.ts';
import { isCampusUrl, isPastSignIn } from './campusAddress.ts';
import { fail, failureOf } from './campusReader.ts';

export interface CampusLogin {
  /** Повторный вызов поднимает уже открытое окно. */
  open(): Promise<ActionResult>;
  close(): void;
}

const cancelled = () => fail('cancelled', 'Вход в кампус не завершён.');
/** Прерванная загрузка: владелец или сайт перешёл дальше. Это не сбой. */
const aborted = -3;

/**
 * Окно, в котором владелец входит сам. Мост приложения и preload сюда не подключены, поэтому страница не
 * видит приложения, а приложение не видит пароля. Уйти с сайта кампуса окно не может.
 */
export function createCampusLogin({
  session,
  parent,
  hidden,
  isOnline,
  isSignedIn,
}: {
  session: () => Session;
  parent: () => BrowserWindow | null;
  hidden: boolean;
  isOnline: () => boolean;
  isSignedIn: () => Promise<boolean>;
}): CampusLogin {
  let current: { window: BrowserWindow; result: Promise<ActionResult>; cancel: () => void } | null = null;

  function open(): Promise<ActionResult> {
    if (current) {
      if (!hidden) {
        current.window.show();
        current.window.focus();
      }
      return current.result;
    }
    const owner = parent();
    const window = new BrowserWindow({
      width: 980,
      height: 760,
      minWidth: 420,
      minHeight: 520,
      ...(owner ? { parent: owner } : {}),
      show: !hidden,
      // Адрес виден всегда: владелец вводит здесь пароль.
      title: `Вход в кампус · ${new URL(campusOrigin).host}`,
      autoHideMenuBar: true,
      webPreferences: {
        session: session(),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webviewTag: false,
        spellcheck: false,
        navigateOnDragDrop: false,
        backgroundThrottling: !hidden,
      },
    });
    window.removeMenu();
    const { webContents } = window;

    let cancel = () => undefined as void;
    const result = new Promise<ActionResult>((resolve) => {
      let isDone = false;
      const finish = (value: ActionResult) => {
        if (isDone) return;
        isDone = true;
        current = null;
        resolve(value);
        if (!window.isDestroyed()) window.destroy();
      };
      cancel = () => finish(cancelled());
      let checks: Promise<unknown> = Promise.resolve();
      /** Адрес ничего не доказывает: открытые страницы есть и без входа. Спрашиваем сайт с этой сессией. */
      const check = () => {
        checks = checks.then(async () => {
          if (!isDone && (await isSignedIn())) finish({ ok: true });
        });
        return checks;
      };
      let isPast = false;
      const arrived = (address: string) => {
        isPast = isPastSignIn(address);
        if (isPast) void check();
      };

      webContents.on('did-navigate', (_event, address) => arrived(address));
      webContents.on('did-navigate-in-page', (_event, address, isMainFrame) => {
        if (isMainFrame) arrived(address);
      });
      webContents.on('did-fail-load', (_event, code, description, _address, isMainFrame) => {
        if (isMainFrame && code !== aborted) finish(failureOf(description, isOnline()));
      });
      webContents.on('render-process-gone', () => finish(fail('failed', 'Окно кампуса закрылось из-за ошибки.')));
      window.on('closed', () => {
        // Владелец мог войти и закрыть окно раньше, чем сайт ответил на проверку.
        if (isDone || !isPast) return finish(cancelled());
        void check().then(() => finish(cancelled()));
      });
    });

    webContents.on('will-frame-navigate', (event) => {
      const isAllowed = event.isMainFrame ? isCampusUrl(event.url) : /^(?:https:|about:)/.test(event.url);
      if (!isAllowed) event.preventDefault();
    });
    webContents.on('will-redirect', (event) => {
      if (event.isMainFrame && !isCampusUrl(event.url)) event.preventDefault();
    });
    webContents.setWindowOpenHandler(({ url }) => {
      if (isCampusUrl(url)) void webContents.loadURL(url).catch(() => undefined);
      return { action: 'deny' };
    });
    // Страница не может удержать окно вопросом «Уйти со страницы?» и сменить адрес в заголовке.
    webContents.on('will-prevent-unload', (event) => event.preventDefault());
    window.on('page-title-updated', (event) => event.preventDefault());

    current = { window, result, cancel };
    // О неудаче сообщает did-fail-load.
    void window.loadURL(`${campusOrigin}/ru/login`).catch(() => undefined);
    return result;
  }

  return { open, close: () => current?.cancel() };
}
