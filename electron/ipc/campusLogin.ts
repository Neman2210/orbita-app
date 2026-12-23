import { BrowserWindow, type Session } from 'electron';
import { campusOrigin, type ActionResult } from '../../src/platform/types.ts';
import { isCampusUrl, isPastSignIn, siteName, type SignInState } from './campusAddress.ts';
import { fail, failureOf } from './campusReader.ts';

export interface CampusLogin {
  /** Повторный вызов поднимает уже открытое окно. */
  open(): Promise<ActionResult>;
  close(): void;
}

/** Паузы перед повторной проверкой, если сайт на неё не ответил. Дальше ждём нового перехода или закрытия окна. */
const retryPauses = [2_000, 5_000, 10_000];
const host = new URL(campusOrigin).host;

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
  isSignedIn: () => Promise<SignInState>;
}): CampusLogin {
  let current: { window: BrowserWindow; result: Promise<ActionResult>; cancel: () => void } | null = null;

  function open(): Promise<ActionResult> {
    // Окно уже закрыто, но сайт ещё отвечает, вошёл ли владелец. Не вошёл: открываем новое.
    if (current?.window.isDestroyed()) return current.result.then((result) => (result.ok ? result : open()));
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
      title: `Вход в кампус · ${host}`,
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
    let refuse: (event: { preventDefault: () => void; url: string }) => void = (event) => event.preventDefault();
    const result = new Promise<ActionResult>((resolve) => {
      let isDone = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = (value: ActionResult) => {
        if (isDone) return;
        isDone = true;
        clearTimeout(timer);
        current = null;
        resolve(value);
        if (!window.isDestroyed()) window.destroy();
      };
      cancel = () => finish(cancelled());
      /** Номер последнего перехода: повторы для прежней страницы прекращаются. */
      let visit = 0;
      /** Адрес ничего не доказывает: открытые страницы есть и без входа. Спрашиваем сайт с этой сессией. */
      const check = async (own: number, attempt = 0) => {
        // Страница может сменить адрес много раз подряд: сайту уходит по одному запросу, затем один для последнего перехода.
        if (isChecking) return;
        isChecking = true;
        const state = await isSignedIn().finally(() => (isChecking = false));
        if (state === 'yes') return finish({ ok: true });
        if (!isDone && own !== visit && isPast && !window.isDestroyed()) return void check(visit);
        const pause = retryPauses[attempt];
        if (isDone || state === 'no' || own !== visit || window.isDestroyed() || pause === undefined) return;
        timer = setTimeout(() => void check(own, attempt + 1), pause);
      };
      let isChecking = false;
      let isPast = false;
      let isShown = false;
      const arrived = (address: string) => {
        visit += 1;
        clearTimeout(timer);
        isShown = true;
        window.setTitle(`Вход в кампус · ${host}`);
        isPast = isPastSignIn(address);
        if (isPast) void check(visit);
      };
      refuse = (event) => {
        event.preventDefault();
        const site = siteName(event.url);
        // Страница уже есть: остаёмся на ней. Иначе осталось бы пустое окно, поэтому причину скажет приложение.
        if (isShown) window.setTitle(`Переход на ${site} запрещён · ${host}`);
        else setImmediate(() => finish(fail('denied', `Вместо входа кампус отправил на ${site}. Приложение туда не переходит.`)));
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
        clearTimeout(timer);
        void isSignedIn().then((state) => {
          if (state === 'yes') finish({ ok: true });
          else finish(state === 'no' ? cancelled() : fail('failed', 'Кампус не ответил, вошёл ли ты. Попробуй войти ещё раз позже.'));
        });
      });
    });

    webContents.on('will-frame-navigate', (event) => {
      if (event.isMainFrame && !isCampusUrl(event.url)) refuse(event);
      if (!event.isMainFrame && !/^(?:https:|about:)/.test(event.url)) event.preventDefault();
    });
    webContents.on('will-redirect', (event) => {
      if (event.isMainFrame && !isCampusUrl(event.url)) refuse(event);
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
