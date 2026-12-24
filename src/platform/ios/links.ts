import { App } from '@capacitor/app';

/**
 * Адреса виджетов. Схему `orbita:` может вызвать любой сайт и любая программа, поэтому подходит только точное
 * совпадение со списком. Те же адреса знает Swift: ios/App/Rules/Sources/Rules/Widgets/WidgetLink.swift.
 * Запуск программ (`orbita://launch/...`) до страницы не доходит, его выполняет нативная часть.
 */
export const widgetSections = ['/today', '/campus', '/campus/assignments', '/contests', '/launcher'] as const;

export const sectionOf = (url: string): string | null =>
  widgetSections.find((path) => url === `orbita://open${path}`) ?? null;

const listeners = new Set<(path: string) => void>();
/** Ссылка пришла раньше, чем оболочка начала слушать. */
let waiting: string | null = null;
let isListening = false;

function deliver(url: string): void {
  const path = sectionOf(url);
  if (path === null) return;
  if (listeners.size === 0) waiting = path;
  else listeners.forEach((listener) => listener(path));
}

/** Слушатель Capacitor один на всё время: при переподписке он на миг пропал бы, и ссылка потерялась бы. */
export function onWidgetLink(listener: (path: string) => void): () => void {
  listeners.add(listener);
  if (!isListening) {
    isListening = true;
    void App.addListener('appUrlOpen', ({ url }) => deliver(url));
  }
  if (waiting !== null) {
    const path = waiting;
    waiting = null;
    listener(path);
  }
  return () => void listeners.delete(listener);
}
