import type {
  ActionResult,
  BackgroundState,
  BoundProgram,
  CampusApi,
  CampusResponse,
  DesktopApi,
  DesktopWidget,
  DesktopWidgetSize,
  DesktopWidgetsState,
  Failure,
  HttpRequest,
  HttpResponse,
  InstalledProgram,
  SecretsApi,
  TypingTile,
  WidgetLook,
  WidgetShift,
  WidgetWindowState,
} from '../../src/platform/types.ts';

/** `window.orbita`: всё, что renderer может попросить у main. */
export interface OrbitaBridge {
  launcher: {
    openItem(id: string): Promise<ActionResult>;
    openUrl(url: string): Promise<ActionResult>;
  };
  secrets: SecretsApi;
  campus: Omit<CampusApi, 'available'>;
  http: {
    request(id: string, request: Omit<HttpRequest, 'signal'>): Promise<HttpResponse | Failure>;
    cancel(id: string): Promise<void>;
  };
  speech: { openTyping(): Promise<ActionResult> };
  desktop: DesktopApi;
  getAppVersion: () => Promise<string>;
  openSection: (path: string) => Promise<void>;
  onOpenSection: (listener: (path: string) => void) => () => void;
}

declare global {
  interface Window {
    /** Есть только в Electron, добавляет preload. */
    orbita?: OrbitaBridge;
  }
}

/** Каналы IPC: аргументы и ответ. Канал без обработчика не соберётся. */
export interface Channels {
  'app:version': { args: []; result: string };
  'background:get': { args: []; result: BackgroundState };
  'background:release': { args: []; result: void };
  'app:open-section': { args: [path: string]; result: void };
  'launcher:open-item': { args: [id: string]; result: ActionResult };
  'launcher:open-url': { args: [url: string]; result: ActionResult };
  'launcher:pick-program': { args: [itemId: string]; result: BoundProgram | null };
  'launcher:list-installed': { args: []; result: InstalledProgram[] };
  'launcher:bind-installed': { args: [itemId: string, programId: string]; result: BoundProgram };
  'launcher:list-programs': { args: []; result: BoundProgram[] };
  'launcher:forget-program': { args: [itemId: string]; result: void };
  'launcher:get-autostart': { args: []; result: boolean };
  'launcher:set-autostart': { args: [enabled: boolean]; result: void };
  'desktop:get-close-to-tray': { args: []; result: boolean | null };
  'desktop:set-close-to-tray': { args: [enabled: boolean]; result: void };
  'widgets:get': { args: []; result: DesktopWidgetsState };
  'widgets:add': { args: [widget: string, size: DesktopWidgetSize, rearrange: boolean]; result: ActionResult };
  'widgets:update': {
    args: [id: string, change: Partial<Pick<DesktopWidget, 'widget' | 'size' | 'opacity' | 'background' | 'screen'>>];
    result: ActionResult;
  };
  'widgets:set-look': { args: [change: Partial<WidgetLook>]; result: void };
  'widgets:arrange': { args: []; result: ActionResult };
  'widgets:restore': { args: []; result: void };
  'widgets:shift': { args: [id: string, shift: WidgetShift]; result: void };
  'widgets:remove': { args: [id: string]; result: void };
  'widgets:set-editing': { args: [editing: boolean]; result: void };
  'widgets:set-hidden': { args: [hidden: boolean]; result: void };
  'widget:get': { args: []; result: WidgetWindowState };
  'widget:drag': { args: [shift: WidgetShift, done: boolean]; result: void };
  'widget:resize': { args: [size: DesktopWidgetSize]; result: ActionResult };
  'widget:remove': { args: []; result: void };
  'widget:finish-editing': { args: []; result: void };
  'widget:arrange': { args: []; result: ActionResult };
  'widget:restore': { args: []; result: void };
  'widget:focus': { args: []; result: void };
  'widget:type': { args: [tile: TypingTile]; result: void };
  'widget-button:set-hidden': { args: [hidden: boolean]; result: void };
  'secrets:is-persistent': { args: []; result: boolean };
  'secrets:get': { args: [key: string]; result: string | null };
  'secrets:set': { args: [key: string, value: string]; result: void };
  'secrets:delete': { args: [key: string]; result: void };
  'campus:open-login': { args: []; result: ActionResult };
  'campus:get': { args: [path: string]; result: CampusResponse | Failure };
  'campus:logout': { args: []; result: ActionResult };
  'http:request': { args: [id: string, request: Omit<HttpRequest, 'signal'>]; result: HttpResponse | Failure };
  'http:cancel': { args: [id: string]; result: void };
  'speech:open-typing': { args: []; result: ActionResult };
}

export type Channel = keyof Channels;
/** Каналы окна виджета о самом себе. */
export type WidgetChannel = Extract<Channel, `widget:${string}`>;
/** Канал кнопки «Скрыть виджеты» на рабочем столе. */
export type ButtonChannel = Extract<Channel, `widget-button:${string}`>;

/** Сообщение main → главное окно: открыть раздел. */
export const sectionEvent = 'app:section';
/** Сообщение main → главное окно: положение окна над обоями или сами обои изменились. */
export const backgroundEvent = 'background:changed';
/** Сообщение main → главное окно: список виджетов рабочего стола изменился. */
export const widgetsEvent = 'widgets:changed';
/** Сообщение main → окно виджета: размер, прозрачность, правка или обои под окном изменились. */
export const widgetStateEvent = 'widget:state';
