import type { ExternalEventKind } from '@/data';
import { addDays, formatDayMonth, formatTime, formatWeekday, parseIsoDate, toIsoDate, type IsoDate } from '@/lib/date';
import { almatyTime, deadlineTime, type Assignment, type AssignmentState, type CampusMoment, type NextLesson } from './engine';
import type { Slot } from './slots';

export const kindTitles: Record<ExternalEventKind, string> = {
  lecture: 'Лекция',
  practice: 'Практика',
  exam: 'Экзамен',
  deadline: 'Срок',
  other: 'Событие',
};

/** Всё, кроме сроков сдачи. */
export const lessonKinds: readonly ExternalEventKind[] = ['lecture', 'practice', 'exam', 'other'];

export const stateTitles: Record<AssignmentState, string> = {
  open: 'Не сдано',
  submitted: 'Сдано',
  graded: 'Оценено',
  returned: 'Вернули на доработку',
  closed: 'Приём закрыт',
  'no-submission': 'Сдавать не нужно',
  'not-assigned': 'Не назначено вам',
  unclear: 'Уточняется',
};

/** «1 запись», «2 записи», «5 записей». */
export function plural(count: number, one: string, few: string, many: string): string {
  const [tens, units] = [count % 100, count % 10];
  const word = tens > 10 && tens < 20 ? many : units === 1 ? one : units > 1 && units < 5 ? few : many;
  return `${count} ${word}`;
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** «Сегодня», «Завтра», «Вчера», «25 декабря». Чужой год дописывается. */
export function dayTitle(date: IsoDate, today: IsoDate): string {
  if (date === today) return 'Сегодня';
  if (date === addDays(today, 1)) return 'Завтра';
  if (date === addDays(today, -1)) return 'Вчера';
  return formatDayMonth(parseIsoDate(date)) + (date.slice(0, 4) === today.slice(0, 4) ? '' : ` ${date.slice(0, 4)}`);
}

export const weekdayTitle = (date: IsoDate): string => capital(formatWeekday(parseIsoDate(date)));

/** Когда данные пришли на это устройство, по его часам: «сегодня в 14:05». */
export function updatedAt(at: number): string {
  const moment = new Date(at);
  return `${dayTitle(toIsoDate(moment), toIsoDate(new Date())).toLowerCase()} в ${formatTime(moment)}`;
}

/** Время публикации, по Алматы: «Вчера, 14:05». */
export const momentText = ({ date, time }: CampusMoment, today: IsoDate): string =>
  [dayTitle(date, today), time].filter(Boolean).join(', ');

/** «Сегодня, до 18:00», «25 декабря, до полуночи». */
export function deadlineText({ deadline }: Pick<Assignment, 'deadline'>, today: IsoDate): string {
  if (!deadline) return 'Без срока';
  const time = deadlineTime(deadline);
  const until = time === null ? null : time.startsWith('до') ? time : `до ${time}`;
  return [dayTitle(deadline.date, today), until].filter(Boolean).join(', ');
}

export const slotTime = ({ startTime, endTime }: Slot): string =>
  startTime === null ? 'время не указано' : endTime === null ? startTime : `${startTime}–${endTime}`;

export const placeOf = ({ room, online }: Pick<Slot, 'room' | 'online'>): string | null =>
  [online && 'онлайн', room].filter(Boolean).join(', ') || null;

export const slotDetail = (slot: Slot): string =>
  [slot.typeName ?? kindTitles[slot.kind], placeOf(slot), slot.teachers.join(', ')].filter(Boolean).join(', ');

const duration = (minutes: number): string => {
  const hours = Math.floor(minutes / 60);
  return [hours > 0 && `${hours} ч`, (minutes % 60 > 0 || hours === 0) && `${minutes % 60} мин`].filter(Boolean).join(' ');
};

/** «ещё 35 мин», «через 1 ч 20 мин», «через 2 дня». */
export function countdown({ lesson, state, minutes }: NextLesson<Slot>, today: IsoDate): string {
  if (state === 'now') return `ещё ${duration(minutes)}`;
  if (minutes < 24 * 60) return `через ${duration(minutes)}`;
  const days = Math.round((almatyTime(lesson.date, '00:00') - almatyTime(today, '00:00')) / 86_400_000);
  return `через ${plural(days, 'день', 'дня', 'дней')}`;
}
