import type { ContestMark } from '@/data';
import { parseIsoDate, type IsoDate } from '@/lib/date';
import { dueDate, isOpen, type FoundContest, type Geo, type Priority } from './engine';
import { markKeyOf, matchMarks, notesOf, withMarkDates } from './match';
import { defaultFilters, type Filters } from './settings';

/** Событие вместе с отметками владельца и всем, что нужно строке списка. */
export interface Contest {
  id: string;
  event: FoundContest;
  /** Новейшая отметка. */
  mark: ContestMark | null;
  /** Заметки всех отметок события. */
  note: string;
  marks: ContestMark[];
  /** Источник больше не показывает событие, оно известно только по отметке. */
  gone: boolean;
  due: IsoDate | null;
  dueWord: 'подать до' | 'начало' | 'идёт до' | '';
  /** Дней до `due`. */
  left: number | null;
  /** Слова для поиска: в начале каждого слова пробел. */
  words: string;
}

const dayMs = 86_400_000;
const daysBetween = (from: IsoDate, to: IsoDate) =>
  Math.round((parseIsoDate(to).getTime() - parseIsoDate(from).getTime()) / dayMs);

const normal = (text: string) => ` ${text.toLowerCase().replaceAll('ё', 'е').replace(/[^\p{L}\p{N}+#]+/gu, ' ')}`;

function toContest(found: FoundContest, marks: ContestMark[], gone: boolean, today: IsoDate): Contest {
  const event = withMarkDates(found, marks, today);
  const note = notesOf(marks);
  const { deadline, start, title, about, place, source, type } = event;
  const due = dueDate(event, today);
  return {
    id: gone ? `mark:${marks[0]?.id}` : `event:${markKeyOf(event)}`,
    event,
    mark: marks[0] ?? null,
    note,
    marks,
    gone,
    due,
    dueWord: !due ? '' : deadline ? 'подать до' : due === start ? 'начало' : 'идёт до',
    left: due ? daysBetween(today, due) : null,
    words: normal([title, about, place, source, type, note].join(' ')),
  };
}

const fromMark = ({ eventKey, title, url, deadline, start, source }: ContestMark): FoundContest => ({
  key: eventKey, title, url, deadline, source, link: null, about: '', type: '', geo: 'unknown', place: '', start,
  // Конец отметка не помнит: прошедшее начало показываем как прошедший срок.
  end: start, prize: '', notes: [], audience: [], major: false, also: [], aliases: [], priority: 4, isNew: false,
});

const byDue = (a: Contest, b: Contest) =>
  (a.left ?? Infinity) - (b.left ?? Infinity) || a.event.title.localeCompare(b.event.title, 'ru') || 0;

/** Всё, что можно показать: открытые события и отметки, чьих событий в списке уже нет. По сроку. */
export function toContests(events: readonly FoundContest[], marks: readonly ContestMark[], today: IsoDate): Contest[] {
  // Список мог быть собран вчера: закрывшееся не показываем и до пересборки.
  const { byEvent, lost } = matchMarks(events.filter((event) => isOpen(event, today)), marks);
  const open = events
    .filter((event) => isOpen(event, today))
    .map((event) => toContest(event, byEvent.get(event) ?? [], false, today));
  const gone = lost.flatMap((group) => (group[0] ? [toContest(fromMark(group[0]), group, true, today)] : []));
  return [...open, ...gone].sort((a, b) => (a.left === null && b.left === null ? 0 : byDue(a, b)));
}

/** Каталоги пишут темы по-английски, поэтому русский запрос ищем и так. */
const aliases: Record<string, string> = {
  ии: 'ai', робот: 'robot', игр: 'game', дизайн: 'design', данн: 'data', медиц: 'health', эколог: 'climate',
  образован: 'education', космос: 'space', финтех: 'fintech', финанс: 'financ',
};

const parseQuery = (query: string): string[][] =>
  normal(query)
    .split(' ')
    .filter(Boolean)
    .map((word) => [
      word,
      ...Object.entries(aliases)
        .filter(([stem]) => word === stem || (stem.length > 2 && word.startsWith(stem)))
        .flat(),
    ]);

const ofMarks: readonly Filters['show'][] = ['saved', 'applied', 'hidden'];
export const showsMarks = ({ show }: Filters): boolean => ofMarks.includes(show);

export function filterContests(contests: readonly Contest[], filters: Filters, query: string): Contest[] {
  const { geo, type, who, show } = filters;
  const words = parseQuery(query);
  return contests.filter((contest) => {
    const { event, mark, gone, left } = contest;
    if (showsMarks(filters)) {
      if (mark?.status !== show) return false;
    } else if (gone || mark?.status === 'hidden') return false;
    if (show === 'new' && !event.isNew) return false;
    if (show === 'week' && (left === null || left > 7)) return false;
    if (geo === 'mine' ? event.geo === 'abroad' : geo !== 'any' && event.geo !== geo) return false;
    if (type && event.type !== type) return false;
    const limited = event.audience.includes('школьники') || event.audience.includes('студенты');
    if (who !== 'any' && limited && !event.audience.includes(who)) return false;
    return words.every((variants) => variants.some((word) => contest.words.includes(` ${word}`)));
  });
}

export const isFiltered = ({ geo, type, who }: Filters, query: string): boolean =>
  geo !== defaultFilters.geo || type !== defaultFilters.type || who !== defaultFilters.who || query.trim() !== '';

export interface Group {
  id: string;
  title: string;
  hint?: string;
  contests: Contest[];
}

/** id карточки группы на странице. */
export const groupAnchor = (id: string) => `contests-${id}`;

const priorities: Record<Priority, [title: string, hint: string]> = {
  1: ['Онлайн', 'Можно участвовать из любого города.'],
  2: ['Казахстан', 'Очные события и олимпиады в стране.'],
  3: ['Масштабные за рубежом', 'Международные олимпиады, известные события и крупные призы.'],
  4: ['Нужно уточнить условия', 'Не указано место или неясно, берут ли участников из Казахстана.'],
  5: ['Остальное за рубежом', 'Местные очные события и конкурсы для жителей других стран.'],
};

/** Группы по приоритету или по сроку. Отмеченное всегда идёт по сроку. */
export function groupContests(contests: readonly Contest[], filters: Filters): Group[] {
  const pick = (id: string, title: string, test: (contest: Contest) => boolean, hint?: string): Group => ({
    id, title, hint, contests: contests.filter(test),
  });
  const groups =
    filters.order === 'priority' && !showsMarks(filters)
      ? ([1, 2, 3, 4, 5] as const).map((priority) =>
          pick(`p${priority}`, priorities[priority][0], ({ event }) => event.priority === priority, priorities[priority][1]),
        )
      : [
          pick('week', 'Ближайшие 7 дней', ({ left }) => left !== null && left >= 0 && left <= 7),
          pick('month', 'В течение месяца', ({ left }) => left !== null && left > 7 && left <= 31),
          pick('later', 'Позже', ({ left }) => left !== null && left > 31),
          pick('undated', 'Дата не указана', ({ left }) => left === null),
          pick('past', 'Срок прошёл', ({ left }) => left !== null && left < 0),
        ];
  return groups.filter((group) => group.contests.length > 0);
}

export const geoTitles: Record<Geo, string> = {
  kz: 'Казахстан', online: 'Онлайн', abroad: 'За рубежом', unknown: 'Место не указано',
};

export function plural(count: number, one: string, few: string, many: string): string {
  const [tens, units] = [count % 100, count % 10];
  const word = tens > 10 && tens < 20 ? many : units === 1 ? one : units >= 2 && units <= 4 ? few : many;
  return `${count} ${word}`;
}

export function leftText(left: number): string {
  if (left < 0) return 'срок прошёл';
  if (left === 0) return 'сегодня';
  if (left === 1) return 'завтра';
  return plural(left, 'день', 'дня', 'дней');
}

/** Подпись под датой: «на подачу 5 дней», «начало завтра». Далеко: только что это за дата. */
export function dueText({ dueWord, left }: Pick<Contest, 'dueWord' | 'left'>): string {
  if (left === null || left < 0 || left > 30) return left !== null && left < 0 ? leftText(left) : dueWord;
  const days = leftText(left);
  if (dueWord === 'подать до') return left === 0 ? 'подать сегодня' : left === 1 ? 'подать до завтра' : `на подачу ${days}`;
  if (dueWord === 'начало') return left > 1 ? `начало через ${days}` : `начало ${days}`;
  return left === 0 ? 'последний день' : left === 1 ? 'идёт до завтра' : `идёт ещё ${days}`;
}

const dayFormat = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' });
const yearFormat = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', year: '2-digit' });

/** «25 янв.», а в другом году, если до него больше полугода, с годом. */
export function shortDate(date: IsoDate, today: IsoDate): string {
  const far = Math.abs(daysBetween(today, date)) > 180;
  return (far ? yearFormat : dayFormat).format(parseIsoDate(date)).replace(/\s?г\.$/, '');
}

/** Ближайшие сроки сохранённых и поданных, затем новые находки. */
export function pickForWidget(contests: readonly Contest[]): Contest[] {
  const mine = contests.filter(
    ({ mark, left }) => (mark?.status === 'saved' || mark?.status === 'applied') && (left === null || left >= 0),
  );
  return [...mine, ...contests.filter(({ event, mark }) => event.isNew && !mark)];
}

/** Движок перечисляет каждый запрос: «страница 1: причина; страница 2: причина». Одинаковые причины сводим вместе. */
export function shortError(error: string): string {
  const reasons = new Map<string, string[]>();
  for (const part of error.split('; ')) {
    const at = part.indexOf(': ');
    const [label, reason] = at < 0 ? ['', part] : [part.slice(0, at), part.slice(at + 2)];
    reasons.set(reason, [...(reasons.get(reason) ?? []), label]);
  }
  const text = [...reasons]
    .map(([reason, labels]) => {
      if (labels.length > 2) return `${reason} (${plural(labels.length, 'запрос', 'запроса', 'запросов')})`;
      return labels[0] ? `${labels.join('; ')}: ${reason}` : reason;
    })
    .join('. ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}
