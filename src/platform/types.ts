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
  /** На рабочем столе не осталось места. */
  | 'no-room'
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

/** Подложка под карточкой виджета на рабочем столе, проценты. Ниже 65 текст поверх светлых обоев не читается. */
export const widgetOpacity = { min: 65, max: 100, initial: 82 } as const;
/** То же у «Прозрачного». Ниже `safe` текст читается не на всяких обоях. */
export const widgetClear = { min: 20, max: 100, safe: widgetOpacity.min } as const;

/**
 * Что известно об обоях на экране. `still`: это картинка Windows. `mixed`: на мониторах разные, и какая где, неизвестно.
 * `live`: поверх картинки Windows рисует другая программа, например Wallpaper Engine.
 */
export type WallpaperKind = 'still' | 'mixed' | 'live';

/** Фон карточек на рабочем столе. `app`: тот же, что у окна «Орбиты», и меняется вместе с ним. */
export const widgetBackgrounds = ['app', 'solid', 'glass', 'clear'] as const;
export type WidgetBackground = (typeof widgetBackgrounds)[number];

/** Общий вид всех виджетов рабочего стола. */
export interface WidgetLook {
  background: WidgetBackground;
  /** Плотность подложки у «Стекла», проценты из `widgetOpacity`. */
  opacity: number;
  /** Плотность подложки у «Прозрачного», проценты из `widgetClear`. `null`: подбирается сама. */
  clear: number | null;
}

/** Те же размеры, что у виджетов в сетке «Сегодня». */
export type DesktopWidgetSize = 'S' | 'M' | 'L' | 'XL';

/** Вся страница «Сегодня» вместо одного виджета. Такое окно на рабочем столе одно, размер S-XL для него ничего не значит. */
export const todayPage = 'today';

/** Виджет на рабочем столе Windows. */
export interface DesktopWidget {
  /** Id окна, а не вида виджета: одинаковых может быть несколько. */
  id: string;
  /** Что показывает: id виджета из реестра, `campus-next`, или `todayPage`. */
  widget: string;
  size: DesktopWidgetSize;
  /** Свой вид. `null`: как у всех. */
  opacity: number | null;
  clear: number | null;
  background: WidgetBackground | null;
  /** Монитор, на котором виджет стоит сейчас. */
  screen: string;
  /** На мониторе не осталось места: виджет не показан. */
  noRoom: boolean;
  /** Свой монитор отключён: виджет вернётся на него, когда тот появится. */
  away: boolean;
}

export interface DesktopWidgetsState {
  widgets: DesktopWidget[];
  look: WidgetLook;
  wallpaper: WallpaperKind;
  /** Раскладку перед «Разложить ровно» ещё можно вернуть. */
  canRestore: boolean;
  screens: { id: string; title: string }[];
  /** Идёт правка на рабочем столе: виджеты лежат поверх окон, их можно таскать. */
  editing: boolean;
  /** Windows не даёт запустить помощника порядка окон: виджеты не показаны, попытки продолжаются. */
  blocked: boolean;
  /** Всё со стола спрятано, осталась только кнопка. Помнится и после перезапуска. */
  hidden: boolean;
  /** Сочетание клавиш, которое прячет и возвращает виджеты. `works: false`: его заняла другая программа. */
  shortcut: { keys: string; works: boolean };
}

/** Сдвиг или изменение размера: мышью в пикселях экрана, стрелкой в клетках сетки. */
export interface WidgetShift {
  /** `resize` тянет правый нижний угол, `left` левый край. */
  mode: 'move' | 'resize' | 'left';
  dx: number;
  dy: number;
  /** `dx` и `dy` это клетки. У страницы «Сегодня» клеток нет, её шаг 20 пикселей. */
  cells?: boolean | undefined;
}

/** Управление виджетами рабочего стола. Доступно только главному окну. */
export interface DesktopWidgetsApi {
  get(): Promise<DesktopWidgetsState>;
  /** `no-room`: свободного места нет. С `rearrange` остальные виджеты раскладываются заново вместе с новым. */
  add(widget: string, size: DesktopWidgetSize, rearrange: boolean): Promise<ActionResult>;
  update(id: string, change: Partial<Pick<DesktopWidget, 'widget' | 'size' | 'opacity' | 'clear' | 'background' | 'screen'>>): Promise<ActionResult>;
  setLook(change: Partial<WidgetLook>): Promise<void>;
  /** «Разложить ровно»: все виджеты плотно, без дыр. `no-room`: столько не помещается, ничего не тронуто. */
  arrange(): Promise<ActionResult>;
  /** «Вернуть как было» после раскладки. */
  restore(): Promise<void>;
  shift(id: string, shift: WidgetShift): Promise<void>;
  remove(id: string): Promise<void>;
  /** Включение сначала возвращает спрятанные виджеты, `add` тоже. */
  setEditing(editing: boolean): Promise<void>;
  /** Спрятать со стола все виджеты и страницу «Сегодня» на всех мониторах или вернуть. */
  setHidden(hidden: boolean): Promise<void>;
  onChange: (listener: (state: DesktopWidgetsState) => void) => () => void;
}

/** То, что окно виджета знает о себе. */
export interface WidgetWindowState {
  /** Окно уже лежит под остальными. Новое Windows кладёт поверх, и страница «Сегодня» до этого ничего не рисует. */
  placed: boolean;
  /** Окно открыла страница «Сегодня» ради поля ввода: курсор сразу в нём. */
  typing: boolean;
  size: DesktopWidgetSize;
  look: WidgetLook;
  editing: boolean;
  /** Все виджеты спрятаны. Нужно кнопке: она одна остаётся на столе. */
  hidden: boolean;
  canRestore: boolean;
  /** Картинка Windows под окном. `null`: ещё не прочитана, обои живые или в Windows выключены эффекты прозрачности. */
  background: BackgroundState | null;
  wallpaper: WallpaperKind;
  /** Что на странице «Сегодня» закрыто виджетами и окном для ввода, от угла страницы. У виджета пусто. */
  covered: CoveredRect[];
}

export interface CoveredRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Карточка страницы «Сегодня», место от угла страницы. */
export interface TypingTile {
  widget: string;
  size: DesktopWidgetSize;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Окно виджета о самом себе. В главном окне все вызовы отклоняются. */
export interface WidgetWindowApi {
  get(): Promise<WidgetWindowState>;
  /** Сдвиг от начала перетаскивания. `done`: отпустили, место запоминается. */
  drag(shift: WidgetShift, done: boolean): Promise<void>;
  resize(size: DesktopWidgetSize): Promise<ActionResult>;
  remove(): Promise<void>;
  finishEditing(): Promise<void>;
  /** Только для панели правки. */
  arrange(): Promise<ActionResult>;
  restore(): Promise<void>;
  /** Окно не забирает фокус само. Просьба дать его, когда нужно печатать. */
  focus(): Promise<void>;
  /**
   * Только для страницы «Сегодня». Она фокус не получает никогда: вместе с ним Windows подняла бы её над всеми окнами.
   * Поэтому печатают в обычном окне того же виджета, которое встаёт ровно поверх его карточки.
   */
  type(tile: TypingTile): Promise<void>;
  /** Только для кнопки «Скрыть виджеты» на рабочем столе. */
  setHidden(hidden: boolean): Promise<void>;
  onState: (listener: (state: WidgetWindowState) => void) => () => void;
}

/** Есть только в Electron. */
export interface DesktopApi {
  readonly widgets: DesktopWidgetsApi;
  readonly widgetWindow: WidgetWindowApi;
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
  /**
   * Заменяет прежний снимок целиком, убирает отметки `settled` и просит систему перерисовать виджеты.
   * Формат: JSON из `features/today/phoneWidgets`. `settled`: строки из `marks()`, которые снимок уже учитывает.
   */
  publish(snapshot: string, settled: readonly string[]): Promise<ActionResult>;
  /** Галочки, которые владелец поставил в виджетах. Запись видят чужие приложения: содержимому не верить. */
  marks(): Promise<string[]>;
  /** Стоит ли на телефоне виджет, который показывает заметки. Без него их текст в снимок не кладут. */
  showsNotes(): Promise<boolean>;
}

/** События одного прослушивания. После `onEnd` или `onFail` других уже не будет. */
export interface SpeechEvents {
  /** Весь распознанный текст с начала, каждый раз заново, а не добавка. */
  onText(text: string): void;
  /** Закончено: владельцем, по тишине или системой. */
  onEnd(text: string): void;
  onFail(failure: Failure): void;
}

/** Встроенное распознавание речи системы, только русский. */
export type SpeechApi =
  /** iPhone: слушает само приложение. Возвращает «закончить»; отпустить микрофон обязано при любом исходе. */
  | { readonly kind: 'listen'; listen(events: SpeechEvents): () => void }
  /** Windows: открывает голосовой ввод системы (Win+H), текст печатается в поле, где стоит курсор. */
  | { readonly kind: 'system'; openTyping(): Promise<ActionResult> };

export interface Platform {
  readonly kind: PlatformKind;
  readonly secrets: SecretsApi;
  readonly campus: CampusApi;
  readonly http: HttpApi;
  readonly desktop: DesktopApi | null;
  readonly phoneWidgets?: PhoneWidgetsApi;
  /** Нет там, где голоса нет: кнопку микрофона тогда не показываем. */
  readonly speech?: SpeechApi;
  openTarget(target: OpenTarget): Promise<ActionResult>;
  getAppVersion(): Promise<string>;
  /** Открывает раздел в главном окне: так работает нажатие в отдельном виджете. `path` от корня: `/notes/<id>`. */
  openSection(path: string): Promise<void>;
  /** Просьба открыть раздел, пришедшая извне: из окна виджета или по ссылке. Возвращает отписку. */
  onOpenSection(listener: (path: string) => void): () => void;
}
