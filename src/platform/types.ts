/** Договор между интерфейсом и платформой. Здесь только типы: файл используют и renderer, и main. */

export type PlatformKind = 'electron' | 'ios' | 'web';

export type OpenTarget =
  /** Ссылка. На ПК открывается в браузере по умолчанию, разрешены только http и https. */
  | { kind: 'url'; url: string }
  /**
   * Ярлык по id. На ПК программу по id находит main, путь в renderer не попадает.
   * `url` нужен iPhone и веб-версии: ссылка или схема приложения.
   */
  | { kind: 'launcherItem'; id: string; url?: string | null };

export type FailReason =
  /** На этой платформе невозможно. */
  | 'unsupported'
  /** Появится в отдельной задаче. */
  | 'not-implemented'
  /** Программа для ярлыка ещё не выбрана на этом ПК. */
  | 'not-configured'
  /** Нет такого id или приложение не установлено. */
  | 'not-found'
  | 'denied'
  | 'failed';

/** Ошибки ожидаемы, поэтому возвращаются значением. `message` на русском, его можно показать. */
export type ActionResult = { ok: true } | { ok: false; reason: FailReason; message: string };

/** Ключи API. ПК: safeStorage. iPhone: Keychain. Веб: только в памяти до перезагрузки. */
export interface SecretsApi {
  isPersistent(): Promise<boolean>;
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}

export type CampusPage =
  | { status: 'ok'; url: string; html: string; fetchedAt: number }
  | { status: 'login-required' }
  | { status: 'offline' }
  | { status: 'error'; message: string };

/** Сессия кампуса живёт в хранилище платформы. Cookies и пароль в интерфейс не передаются. */
export interface CampusApi {
  /** `false` там, где войти нельзя (веб-версия). */
  readonly available: boolean;
  /** Открывает окно кампуса. Завершается, когда владелец вошёл или закрыл окно. */
  openLogin(): Promise<ActionResult>;
  /** GET страницы кампуса с сохранённой сессией. `path` от корня сайта: `/ru/...`. */
  fetchPage(path: string): Promise<CampusPage>;
  /** Удаляет сессию с устройства. */
  logout(): Promise<ActionResult>;
}

export interface BoundProgram {
  itemId: string;
  /** Имя файла без пути. */
  name: string;
}

/** Есть только в Electron. */
export interface DesktopApi {
  /** Системный диалог выбора программы для ярлыка. `null`: владелец передумал. */
  pickProgram(itemId: string): Promise<BoundProgram | null>;
  listPrograms(): Promise<BoundProgram[]>;
  forgetProgram(itemId: string): Promise<void>;
  getAutostart(): Promise<boolean>;
  setAutostart(enabled: boolean): Promise<void>;
}

export interface Platform {
  readonly kind: PlatformKind;
  readonly secrets: SecretsApi;
  readonly campus: CampusApi;
  readonly desktop: DesktopApi | null;
  openTarget(target: OpenTarget): Promise<ActionResult>;
  getAppVersion(): Promise<string>;
}
