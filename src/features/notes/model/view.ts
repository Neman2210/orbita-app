import type { Folder, Note } from '@/data';
import { formatDayMonth, formatTime, toIsoDate } from '@/lib/date';

/** Что показывает список: все записи, корзина или папка по id. */
export type Place = 'all' | 'trash' | (string & {});

export const placeTitles = { all: 'Все записи', trash: 'Корзина' } as const;

export const placeTitle = (place: Place, folders: readonly Folder[]): string =>
  place === 'trash'
    ? placeTitles.trash
    : (folders.find((folder) => folder.id === place)?.name ?? placeTitles.all);

const query = (place: Place) => (place === 'all' ? '' : `?folder=${place}`);
export const placePath = (place: Place) => `/notes${query(place)}`;
export const notePath = (id: string, place: Place = 'all') => `/notes/${id}${query(place)}`;
export const foldersPath = '/notes/folders';
export const newNotePath = '/notes/new';

const lines = (note: Note) =>
  note.plainText
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

/** Без названия запись узнают по первой строке, как в заметках iPhone. */
export const noteTitle = (note: Note): string => note.title.trim() || (lines(note)[0] ?? 'Без названия');

/** Ни названия, ни текста, ни пометок: хранить нечего. */
export const isBlank = (note: Pick<Note, 'title' | 'content' | 'color' | 'pinned'>): boolean =>
  note.title.trim() === '' && note.content === null && note.color === null && !note.pinned;

/** Начало текста, а при поиске место рядом с найденным словом. */
export function notePreview(note: Note, words: readonly string[] = []): string {
  const text = lines(note)
    .slice(note.title.trim() ? 0 : 1)
    .join(' ')
    .normalize('NFC');
  const plain = fold(text);
  const found = Math.min(...words.map((word) => plain.indexOf(word)).filter((index) => index >= 0));
  const from = Number.isFinite(found) && found > 40 ? text.lastIndexOf(' ', found - 16) + 1 : 0;
  return (from > 0 ? '…' : '') + text.slice(from, from + 240);
}

/**
 * Регистр, «ё» и способ записи буквы («й» бывает из двух символов) на поиск не влияют.
 * У текста в NFC длина не меняется: по ней ищется место в превью.
 */
const fold = (text: string) => text.normalize('NFC').toLocaleLowerCase('ru').replaceAll('ё', 'е');

export const searchWords = (text: string): string[] => fold(text).split(/\s+/).filter(Boolean);

export function matches(note: Note, words: readonly string[]): boolean {
  const text = fold(`${note.title}\n${note.plainText}`);
  return words.every((word) => text.includes(word));
}

/** Закреплённые сверху, дальше недавно изменённые. */
export const byRecent = (a: Note, b: Note) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt;

export function noteDate(time: number, now = new Date()): string {
  const date = new Date(time);
  if (toIsoDate(date) === toIsoDate(now)) return formatTime(date);
  const day = formatDayMonth(date);
  return date.getFullYear() === now.getFullYear() ? day : `${day} ${date.getFullYear()}`;
}

/** 1 запись, 2 записи, 5 записей. */
export function plural(count: number, one: string, few: string, many: string): string {
  const [tens, units] = [count % 100, count % 10];
  const word = tens > 10 && tens < 20 ? many : units === 1 ? one : units > 1 && units < 5 ? few : many;
  return `${count} ${word}`;
}
