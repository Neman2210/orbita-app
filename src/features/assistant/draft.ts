import { addDays, formatDayMonth, formatWeekday, fromMinutes, parseIsoDate, startOfWeek, toIsoDate, toMinutes, weekdayOf, type IsoDate } from '@/lib/date';
import { minutesInDay, nextOccurrence } from '@/features/planner';
import { actionSchema, type Action, type Proposal, type TaskProposal } from './schema';

export interface Clock {
  today: IsoDate;
  /** Минуты от полуночи. */
  minutes: number;
}
/** Часы устройства, как у planner. */
export const clockAt = (now: Date): Clock => ({ today: toIsoDate(now), minutes: now.getHours() * 60 + now.getMinutes() });

export interface FolderName {
  id: string;
  name: string;
}
export interface Context {
  clock: Clock;
  folders: readonly FolderName[];
}

/** Чего мы ещё не знаем. Пока здесь что-то есть, запись не сохраняется. */
export interface Open {
  /** Раздел не назван: «молоко». В черновике пока дело. */
  section?: { withLink: string | null };
  /** День не назван или назван неделей. `weekly`: повтор «раз в неделю» без дня. */
  day?: 'any' | 'week' | 'thisWeek' | 'weekend' | 'weekly';
  /** «в четверг» в четверг, «в эту среду» в пятницу, «23 декабря» двадцать четвёртого: какой из двух дней. */
  which?: { weekday?: number; isNight?: boolean; near: IsoDate; next: IsoDate };
  /** «в 9»: утра или вечера. */
  bareHour?: boolean;
  /** Время нужно спросить: названо несуществующее, «утром» или у встречи его нет. */
  time?: boolean;
  /** Часть дня из ответа: «сегодня вечером». Решает, какие это «в 8». */
  part?: string;
  /** «созвон в 9 обсудить план»: время это или часть названия. */
  maybeTime?: { text: string; hour: number };
  /** Владелец подтвердил прошедшее время. */
  pastOk?: boolean;
  /** «Такой даты нет: 30 февраля». Стоит перед вопросом. */
  note?: string;
  folderId?: string | null;
  /** Привычке назвали время, а его у привычек нет. */
  habitTime?: TaskProposal;
  /** Понял Claude, а не правила: перед записью показать, что получилось. */
  confirm?: boolean;
}
export interface Draft {
  action: Proposal;
  open: Open;
}

export type QuestionId =
  | 'section' | 'title' | 'url' | 'isTime' | 'time' | 'day' | 'which' | 'half' | 'past' | 'folder' | 'folderChoice' | 'goalYear' | 'habitDays' | 'habitTime' | 'confirm' | 'free';
export interface Option {
  label: string;
  value: string;
}
export interface Question {
  id: QuestionId;
  text: string;
  options: Option[];
}

/** «сегодня, четверг, 24 декабря», «понедельник, 28 декабря». Чужой год дописывается. */
export function dayWords(date: IsoDate, today: IsoDate): string {
  const day = parseIsoDate(date);
  const near = date === today ? 'сегодня, ' : date === addDays(today, 1) ? 'завтра, ' : date === addDays(today, -1) ? 'вчера, ' : '';
  const year = date.slice(0, 4) === today.slice(0, 4) ? '' : ` ${date.slice(0, 4)} года`;
  return `${near}${formatWeekday(day)}, ${formatDayMonth(day)}${year}`;
}

export const capital = (text: string) => text.replace(/^[а-яё]/, (char) => char.toUpperCase());
const shortDay = (date: IsoDate) => `${formatWeekday(parseIsoDate(date))}, ${formatDayMonth(parseIsoDate(date))}`;

/** «9 утра», «3 часа дня» без «часа»: «3 дня». */
function hourWords(start: number): string {
  const [hours, minutes] = [Math.floor(start / 60), start % 60];
  const part = hours < 4 ? 'ночи' : hours < 12 ? 'утра' : hours < 17 ? 'дня' : 'вечера';
  const shown = hours > 12 ? hours - 12 : hours;
  return `${shown}${minutes ? `:${String(minutes).padStart(2, '0')}` : ''} ${part === 'дня' && !minutes ? (shown === 1 ? 'час дня' : shown < 5 ? 'часа дня' : 'часов дня') : part}`.replace('1 час дня', 'час дня');
}

export const titleOf = ({ action }: Draft): string => (action.kind === 'note' ? action.text : action.title);
const quoted = (draft: Draft) => {
  const title = titleOf(draft);
  return title ? `«${title.length > 60 ? `${title.slice(0, 57)}…` : title}»` : '';
};

const latest = ({ startTime }: TaskProposal, isBare: boolean) => (startTime === null ? null : toMinutes(startTime) + (isBare ? 720 : 0));
const isBehind = (action: TaskProposal, clock: Clock, isBare: boolean) => {
  const start = latest(action, isBare);
  return start !== null && start < clock.minutes;
};

/** Сдвигает «в 9» на вечер. Повтор мог начинаться завтра только потому, что утро прошло. */
export function toEvening(action: TaskProposal, clock: Clock): TaskProposal {
  if (action.startTime === null) return action;
  const start = toMinutes(action.startTime) + 720;
  const end = action.endTime === null ? null : Math.min(minutesInDay, toMinutes(action.endTime) + 720);
  const moved = { ...action, startTime: fromMinutes(start), endTime: end === null ? null : fromMinutes(end) };
  const { recurrence, date } = action;
  if (recurrence === null || recurrence.freq === 'monthly' || date === null || date > addDays(clock.today, 7)) return moved;
  const from = start < clock.minutes ? addDays(clock.today, 1) : clock.today;
  // «Раз в неделю»: дня в самом повторе нет, его владелец назвал отдельно, и он лежит только в дате.
  const weekdays = recurrence.freq === 'weekly' && recurrence.weekdays.length === 0 ? [weekdayOf(date)] : recurrence.weekdays;
  return { ...moved, date: nextOccurrence({ date: from, recurrence: { ...recurrence, weekdays, interval: 1 } }, from) ?? date };
}

const normal = (text: string) => text.toLowerCase().replaceAll('ё', 'е').replace(/[«»"']/g, '').replace(/\s+/g, ' ').trim();
const stem = (text: string) => (text.length > 3 ? text.replace(/[аеиоуыэюяйь]+$/, '') : text);
/** Папка по имени в любом падеже. */
export function findFolders(folders: readonly FolderName[], name: string): FolderName[] {
  const wanted = normal(name);
  const exact = folders.filter((folder) => normal(folder.name) === wanted);
  return exact.length > 0 ? exact : folders.filter((folder) => stem(normal(folder.name)) === stem(wanted));
}

/** Решает то, где выбора нет: сегодня в 14:04 «сегодня в 9» может быть только вечером. */
export function settle(draft: Draft, { clock, folders }: Context): Draft {
  const { action, open } = draft;
  if (action.kind === 'task' && open.bareHour && action.date === clock.today && action.recurrence === null && action.startTime !== null) {
    const start = toMinutes(action.startTime);
    if (start < clock.minutes && start + 720 >= clock.minutes) return { action: toEvening(action, clock), open: { ...open, bareHour: false } };
  }
  if (action.kind === 'note' && action.folder !== null && open.folderId === undefined) {
    const found = findFolders(folders, action.folder);
    if (found.length === 1) return { action, open: { ...open, folderId: found[0]?.id ?? null } };
  }
  // В декабре «цель на год» это может быть и следующий год.
  if (action.kind === 'goal' && action.year === null && !clock.today.slice(5).startsWith('12')) {
    return { action: { ...action, year: Number(clock.today.slice(0, 4)) }, open };
  }
  if (action.kind === 'link' && action.url !== null && !action.title) {
    return { action: { ...action, title: new URL(action.url).hostname.replace(/^www\./, '') }, open };
  }
  return draft;
}

const thisNext = [
  ['Этот', 'следующий'], ['Этот', 'следующий'], ['Эта', 'следующая'], ['Этот', 'следующий'], ['Эта', 'следующая'], ['Эта', 'следующая'], ['Это', 'следующее'],
];

function dayOptions({ action, open }: { action: TaskProposal; open: Open }, clock: Clock): Option[] {
  const monday = startOfWeek(clock.today);
  const option = (date: IsoDate): Option => ({ label: capital(shortDay(date)), value: date });
  if (open.day === 'weekly') {
    return [0, 1, 2, 3, 4, 5, 6]
      .map((shift) => addDays(clock.today, shift))
      .sort((a, b) => weekdayOf(a) - weekdayOf(b))
      .map((date) => ({ label: capital(formatWeekday(parseIsoDate(date))), value: date }));
  }
  if (open.day === 'week') return [7, 8, 9, 10, 11, 12, 13].map((shift) => option(addDays(monday, shift)));
  if (open.day === 'thisWeek') return [0, 1, 2, 3, 4, 5, 6].map((shift) => addDays(monday, shift)).filter((date) => date >= clock.today).map(option);
  if (open.day === 'weekend') {
    return [5, 6].map((shift) => addDays(monday, shift)).filter((date) => date >= clock.today).map(option);
  }
  return [
    ...(isBehind(action, clock, open.bareHour ?? false) ? [] : [{ label: `Сегодня, ${formatDayMonth(parseIsoDate(clock.today))}`, value: clock.today }]),
    { label: `Завтра, ${formatDayMonth(parseIsoDate(addDays(clock.today, 1)))}`, value: addDays(clock.today, 1) },
    ...(action.startTime === null ? [{ label: 'Без даты', value: 'none' }] : []),
  ];
}

const titleQuestions: Record<Proposal['kind'], string> = {
  task: 'Что записать?',
  note: 'Что записать в заметку?',
  goal: 'Какая цель?',
  habit: 'Какая привычка?',
  project: 'Как назвать проект?',
  link: 'Как назвать ярлык?',
};

/** Что спросить дальше. `null`: всё ясно, можно сохранять. */
export function nextQuestion(draft: Draft, { clock, folders }: Context): Question | null {
  const { action, open } = draft;
  const name = quoted(draft);
  const ask = (id: QuestionId, text: string, options: Option[] = []): Question => ({ id, text: [open.note, text].filter(Boolean).join('. '), options });

  if (open.section) {
    return ask('section', `Куда записать ${name}?`, [
      { label: 'Дело', value: 'task' },
      { label: 'Заметка', value: 'note' },
      { label: 'Цель на год', value: 'goal' },
      { label: 'Привычка', value: 'habit' },
      { label: 'Проект', value: 'project' },
      ...(open.section.withLink ? [{ label: 'Ярлык', value: 'link' }] : []),
    ]);
  }
  if (action.kind === 'link' && action.url === null) return ask('url', `Какой адрес у ярлыка${name && ` ${name}`}? Например, youtube.com`);
  if (!titleOf(draft)) return ask('title', titleQuestions[action.kind]);

  if (action.kind === 'note') {
    if (action.folder === null || open.folderId !== undefined) return null;
    const found = findFolders(folders, action.folder);
    if (found.length > 1) {
      return ask('folderChoice', `Папок «${action.folder}» несколько. В какую?`, [...found.map(({ id, name: label }) => ({ label, value: id })), { label: 'Без папки', value: 'none' }]);
    }
    return ask('folder', `Папки «${action.folder}» нет. Куда положить заметку?`, [{ label: 'Без папки', value: 'none' }, ...folders.slice(0, 4).map(({ id, name: label }) => ({ label, value: id }))]);
  }
  if (action.kind === 'goal') {
    if (action.year !== null) return null;
    const year = Number(clock.today.slice(0, 4));
    return ask('goalYear', `${name}: цель на какой год?`, [year, year + 1].map((value) => ({ label: String(value), value: String(value) })));
  }
  if (action.kind === 'habit') {
    if (open.habitTime) {
      return ask('habitTime', `У привычки нет времени. Как записать ${name}?`, [
        { label: 'Привычка без времени', value: 'habit' },
        { label: 'Дело с повтором', value: 'task' },
      ]);
    }
    if (action.weekdays !== null && action.weekdays.length > 0) return null;
    return ask('habitDays', `${name}: в какие дни?`, [
      { label: 'Каждый день', value: '1234567' },
      { label: 'По будням', value: '12345' },
      { label: 'По выходным', value: '67' },
    ]);
  }
  if (action.kind !== 'task') return null;

  if (open.maybeTime) {
    return ask('isTime', `${name}: «${open.maybeTime.text}» это время?`, [
      { label: 'Да, время', value: 'yes' },
      { label: 'Нет, часть названия', value: 'no' },
    ]);
  }
  if (open.which) {
    const { weekday, near, next } = open.which;
    if (open.which.isNight) {
      const night = (date: IsoDate) => `На ${formatDayMonth(parseIsoDate(date))}`;
      return ask('which', `${night(near)} или ${night(next).toLowerCase()}: какая это ночь?`, [
        { label: `${night(near)}, в ${action.startTime ?? ''}`, value: 'near' },
        { label: `${night(next)}, в ${action.startTime ?? ''}`, value: 'next' },
      ]);
    }
    if (weekday === undefined) {
      const full = (date: IsoDate) => `${formatDayMonth(parseIsoDate(date))} ${date.slice(0, 4)}`;
      return ask('which', `${capital(formatDayMonth(parseIsoDate(near)))} уже прошло. Какой день записать?`, [
        { label: full(next), value: 'next' },
        { label: `${full(near)}, прошедший`, value: 'near' },
      ]);
    }
    const [first = '', second = ''] = thisNext[weekday - 1] ?? [];
    const label = formatWeekday(parseIsoDate(near));
    const isToday = near === clock.today;
    const passed = near < clock.today || (isToday && isBehind(action, clock, open.bareHour ?? false));
    const why = !isToday ? `${first} ${label} уже ${weekday === 7 ? 'прошло' : weekday === 3 || weekday === 5 || weekday === 6 ? 'прошла' : 'прошёл'}` : `Сегодня ${label}${passed ? `, и ${action.startTime ?? ''} уже прошло` : ''}`;
    const options = [
      { label: `${first}, ${formatDayMonth(parseIsoDate(near))}`, value: 'near' },
      { label: `${capital(second)}, ${formatDayMonth(parseIsoDate(next))}`, value: 'next' },
    ];
    return ask('which', `${why}. ${first} ${label} или ${second}?`, options);
  }
  if (open.day) {
    const text = open.day === 'any' ? 'На какой день?' : open.day === 'weekend' ? 'В субботу или в воскресенье?' : 'В какой день недели?';
    return ask('day', `${name}. ${text}`, dayOptions({ action, open }, clock));
  }
  if (open.time && action.startTime === null) return ask('time', `${name}${open.part ? `, ${open.part}` : ''}. Во сколько?`, [{ label: 'Без времени', value: 'none' }]);
  if (open.bareHour && action.startTime !== null) {
    const start = toMinutes(action.startTime);
    const [morning, evening] = [hourWords(start), hourWords(start + 720)];
    return ask('half', `В ${morning} или в ${evening}?`, [
      { label: `В ${morning}`, value: 'am' },
      { label: `В ${evening}`, value: 'pm' },
    ]);
  }
  if (action.date !== null && action.recurrence === null && !open.pastOk) {
    if (action.date < clock.today) {
      return ask('past', `${capital(shortDay(action.date))}: этот день уже прошёл. Всё равно записать?`, [
        { label: 'Да, записать', value: 'ok' },
        { label: 'Не записывать', value: 'cancel' },
      ]);
    }
    if (action.date === clock.today && isBehind(action, clock, false)) {
      return ask('past', `Сегодня ${action.startTime ?? ''} уже прошло. Когда?`, [
        { label: `Завтра, ${formatDayMonth(parseIsoDate(addDays(clock.today, 1)))}, в ${action.startTime ?? ''}`, value: addDays(clock.today, 1) },
        { label: 'Всё равно сегодня', value: 'ok' },
      ]);
    }
  }
  return null;
}

/** Черновик без вопросов становится записью. Ошибка zod здесь значит нашу ошибку: в базу ничего не попадёт. */
export function finish({ action, open }: Draft): Action {
  if (action.kind === 'note') return actionSchema.parse({ kind: 'note', text: action.text, folderId: open.folderId ?? null });
  if (action.kind !== 'task' || action.startTime === null || action.endTime !== null) return actionSchema.parse(action);
  // Час по умолчанию, как у быстрого поля.
  return actionSchema.parse({ ...action, endTime: fromMinutes(Math.min(minutesInDay, toMinutes(action.startTime) + 60)) });
}

/** День недели этой недели или следующей: для «в четверг», сказанного в четверг. */
export const weekdayChoice = (weekday: number, clock: Clock) => {
  const near = addDays(startOfWeek(clock.today), weekday - 1);
  return { weekday, near, next: addDays(near, 7) };
};
export const todayWeekday = ({ today }: Clock) => weekdayOf(today);
