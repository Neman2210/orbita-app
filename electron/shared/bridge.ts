import type {
  ActionResult,
  BackgroundState,
  BoundProgram,
  CampusApi,
  CampusResponse,
  DesktopApi,
  Failure,
  HttpRequest,
  HttpResponse,
  InstalledProgram,
  SecretsApi,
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
  'secrets:is-persistent': { args: []; result: boolean };
  'secrets:get': { args: [key: string]; result: string | null };
  'secrets:set': { args: [key: string, value: string]; result: void };
  'secrets:delete': { args: [key: string]; result: void };
  'campus:open-login': { args: []; result: ActionResult };
  'campus:get': { args: [path: string]; result: CampusResponse | Failure };
  'campus:logout': { args: []; result: ActionResult };
  'http:request': { args: [id: string, request: Omit<HttpRequest, 'signal'>]; result: HttpResponse | Failure };
  'http:cancel': { args: [id: string]; result: void };
}

export type Channel = keyof Channels;

/** Сообщение main → главное окно: открыть раздел. */
export const sectionEvent = 'app:section';
/** Сообщение main → главное окно: положение окна над обоями или сами обои изменились. */
export const backgroundEvent = 'background:changed';
