import type { IsoDate } from '@/lib/date';
import { ageNote, audienceOf, classify } from './classify';
import { unescapeHtml } from './entities';
import { oneLine, plain, safeUrl } from './text';

export type Geo = 'kz' | 'online' | 'abroad' | 'unknown';

/** Событие из одного источника. Весь текст чужой: показывать только как текст, не как разметку. */
export interface ContestEvent {
  /** Подпись источника: «Devpost», «Telegram @канал», «Поиск: сайт». */
  source: string;
  title: string;
  /** Всегда http или https. */
  url: string;
  /** Страница самого события, если `url` ведёт на пост о нём. */
  link: string | null;
  about: string;
  type: string;
  geo: Geo;
  place: string;
  start: IsoDate | null;
  end: IsoDate | null;
  deadline: IsoDate | null;
  prize: string;
  notes: string[];
  audience: string[];
  /** Источник сам считает событие международным. */
  major: boolean;
}

export interface EventDraft {
  source: string;
  title: string;
  url: string | null | undefined;
  link?: string | null;
  about?: string;
  type?: string;
  geo?: Geo;
  place?: string;
  start?: IsoDate | null;
  end?: IsoDate | null;
  deadline?: IsoDate | null;
  prize?: string;
  notes?: string[];
  /** Без него возраст угадывается по тексту. */
  audience?: string[];
  major?: boolean;
}

/** `null`, если у события нет названия или безопасной ссылки. */
export function makeEvent(draft: EventDraft): ContestEvent | null {
  const { source, about = '', geo = 'unknown', start = null, end = null, deadline = null, major = false } = draft;
  const title = oneLine(plain(unescapeHtml(draft.title)), 160);
  const url = safeUrl(draft.url);
  if (!title || !url) return null;
  const text = `${draft.title}\n${about}`;
  const age = ageNote(text);
  const place = draft.place ?? '';
  return {
    source,
    title,
    url,
    link: safeUrl(draft.link),
    about: oneLine(plain(about), 280),
    type: draft.type || classify(draft.title, '') || classify(about),
    geo,
    place: place.startsWith('http') ? '' : oneLine(plain(place), 90),
    start,
    end,
    deadline,
    prize: oneLine(plain(draft.prize ?? ''), 60),
    notes: [...(draft.notes ?? []), ...(age ? [age] : [])].map((note) => oneLine(plain(note), 120)),
    audience: draft.audience ?? audienceOf(text),
    major,
  };
}
