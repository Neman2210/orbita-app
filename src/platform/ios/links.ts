import { App } from '@capacitor/app';

/**
 * Адреса виджетов. Схему `orbita:` может вызвать любой сайт и любая программа, поэтому подходит только точное
 * совпадение со списком или с адресом заметки. Те же адреса знает Swift: ios/App/Rules/Sources/Rules/Widgets/WidgetLink.swift.
 * Запуск программ (`orbita://launch/...`) до страницы не доходит, его выполняет нативная часть.
 */
export const widgetSections = [
  '/today', '/today/new', '/campus', '/campus/assignments', '/contests', '/launcher', '/notes', '/notes/new',
] as const;

/**
 * Одна заметка: `orbita://open/notes/<id>`, id только в том виде, в каком его создаёт приложение. Ссылка лишь
 * открывает: удалить, изменить или подставить текст через неё нельзя, а незнакомый id ведёт к списку заметок.
 */
const noteLink = /^orbita:\/\/open(\/notes\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/;

export const sectionOf = (url: string): string | null =>
  widgetSections.find((path) => url === `orbita://open${path}`) ?? noteLink.exec(url)?.[1] ?? null;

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
