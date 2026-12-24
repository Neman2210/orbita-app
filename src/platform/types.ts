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
  | 'timeout'
  | 'too-large'
  | 'cancelled'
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

export interface HttpRequest {
  /** Только https и только открытый интернет: местные адреса отклоняются, в том числе после перенаправлений. */
  url: string;
  method: 'GET' | 'POST';
  /** Разрешены accept, accept-language, content-type, referer, user-agent, if-none-match, if-modified-since. */
  headers?: Record<string, string>;
  /** Только для POST, до 100 КБ. */
  body?: string;
  /** На всё вместе с перенаправлениями, от 100 мс до минуты. */
  timeoutMs: number;
  signal?: AbortSignal;
}

export interface HttpResponse {
  ok: true;
  /** Ответ 404 или 500 это тоже `ok: true`: страница получена. */
  status: number;
  finalUrl: string;
  contentType: string;
  /** До 5 МБ, уже в Юникоде. */
  body: string;
}

/** Открытые страницы без cookies и входа. С сессией кампуса не связано. */
export interface HttpApi {
  /** `false` в вебе: чужие сайты закрыты CORS. */
  readonly available: boolean;
  request(request: HttpRequest): Promise<HttpResponse | Failure>;
}

export interface BoundProgram {
  itemId: string;
  /** Имя файла без пути. */
  name: string;
}

/** Программа из меню «Пуск». */
export interface InstalledProgram {
  /** Временный: действует до следующего `listInstalled`. Что это за программа, знает только main. */
  id: string;
  name: string;
}

/** Положение обоев, как в параметрах Windows. */
export type WallpaperFit = 'fill' | 'fit' | 'stretch' | 'center' | 'tile' | 'span';

export interface BackgroundState {
  /** `false`: в Windows выключены эффекты прозрачности. */
  available: boolean;
  /** Адрес картинки обоев внутри приложения. `null`: на рабочем столе сплошной цвет `color`. */
  image: string | null;
  fit: WallpaperFit;
  color: string;
  /** Экран, на котором стоит окно, относительно левого верхнего угла страницы. */
  display: { x: number; y: number; width: number; height: number };
}

/** Есть только в Electron. */
export interface DesktopApi {
  /** Системный диалог выбора программы для ярлыка. `null`: владелец передумал. */
  pickProgram(itemId: string): Promise<BoundProgram | null>;
  /** Программы из меню «Пуск» по алфавиту, в том числе из Microsoft Store. */
  listInstalled(): Promise<InstalledProgram[]>;
  /**
   * Связывает ярлык с программой. `programId`: id из последнего `listInstalled` или id другого ярлыка,
   * у которого программа на этом ПК уже есть. Незнакомый отклоняется.
   */
  bindInstalled(itemId: string, programId: string): Promise<BoundProgram>;
  listPrograms(): Promise<BoundProgram[]>;
  forgetProgram(itemId: string): Promise<void>;
  /** Обои рабочего стола для фона «Стекло» и «Прозрачный». */
  getBackground(): Promise<BackgroundState>;
  /** Фон снова обычный: main забывает картинку и перестаёт сообщать о движении окна. */
  releaseBackground(): Promise<void>;
  /** Окно сдвинули, обои или настройки Windows сменились. Приходит после первого `getBackground`. */
  onBackground: (listener: (state: BackgroundState) => void) => () => void;
  getAutostart(): Promise<boolean>;
  setAutostart(enabled: boolean): Promise<void>;
  /** Оставаться в трее при закрытии окна. `null`: владелец ещё не выбирал, приложение спросит. */
  getCloseToTray(): Promise<boolean | null>;
  setCloseToTray(enabled: boolean): Promise<void>;
}

/** Есть только на iPhone. Виджеты живут отдельно от приложения и видят только этот снимок. */
export interface PhoneWidgetsApi {
  /** Заменяет прежний снимок целиком и просит систему перерисовать виджеты. Формат: JSON из `features/today/phoneWidgets`. */
  publish(snapshot: string): Promise<ActionResult>;
}

export interface Platform {
  readonly kind: PlatformKind;
  readonly secrets: SecretsApi;
  readonly campus: CampusApi;
  readonly http: HttpApi;
  readonly desktop: DesktopApi | null;
  readonly phoneWidgets?: PhoneWidgetsApi;
  openTarget(target: OpenTarget): Promise<ActionResult>;
  getAppVersion(): Promise<string>;
  /** Открывает раздел в главном окне: так работает нажатие в отдельном виджете. `path` от корня: `/notes/<id>`. */
  openSection(path: string): Promise<void>;
  /** Просьба открыть раздел, пришедшая извне: из окна виджета или по ссылке. Возвращает отписку. */
  onOpenSection(listener: (path: string) => void): () => void;
}
