/** Договор между интерфейсом и платформой. Файл используют и renderer, и main, поэтому здесь нет зависимостей. */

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
  | 'offline'
  | 'failed';

export interface Failure {
  ok: false;
  reason: FailReason;
  /** На русском, можно показать владельцу. */
  message: string;
}

/** Ошибки ожидаемы, поэтому возвращаются значением, а не исключением. */
export type ActionResult = { ok: true } | Failure;

/** Ключи API. ПК: safeStorage. iPhone: Keychain. Веб: только в памяти до перезагрузки. */
export interface SecretsApi {
  isPersistent(): Promise<boolean>;
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}

export const campusOrigin = 'https://campus.example.edu';

/** Ответ кампуса как есть: и JSON, и HTML. Формат описан в docs/CAMPUS.md. */
export interface CampusResponse {
  ok: true;
  status: number;
  /** Адрес после перенаправлений. Истёкшая сессия: статус 200, а адрес уже страницы входа. */
  finalUrl: string;
  contentType: string;
  body: string;
}

/**
 * Сессия кампуса живёт в хранилище платформы. Cookies и пароль в интерфейс не передаются.
 * Изменяющих запросов нет намеренно.
 */
export interface CampusApi {
  /** `false` там, где войти нельзя (веб-версия). */
  readonly available: boolean;
  /** Открывает окно кампуса. Завершается, когда владелец вошёл или закрыл окно. */
  openLogin(): Promise<ActionResult>;
  /** Только GET и только `campusOrigin`. `path` от корня сайта: `/ru/assignments`. */
  get(path: string): Promise<CampusResponse | Failure>;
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
  /** Открывает раздел в главном окне: так работает нажатие в отдельном виджете. `path` от корня: `/notes/<id>`. */
  openSection(path: string): Promise<void>;
  /** Просьба открыть раздел, пришедшая извне: из окна виджета или по ссылке. Возвращает отписку. */
  onOpenSection(listener: (path: string) => void): () => void;
}
