import { addDays, fromMinutes, toMinutes, weekdayOf } from '@/lib/date';
import { todayWeekday, weekdayChoice, type Clock, type Draft, type Open } from './draft';
import { siteOf } from './rules';
import type { Proposal, TaskProposal } from './schema';
import { normalizeSpeech, word } from './speech';

const weekdayPatterns = ['понедельник[а-я]*|пн', 'вторник[а-я]*|вт', 'сред[уыа]|ср', 'четверг[а-я]*|чт', 'пятниц[а-я]*|пт', 'суббот[уыае]|сб', 'воскресень[а-я]*|вс'];
/** День назван иначе, чем днём недели. */
const otherDay = word(
  'сегодня|завтра|послезавтра|вчера|позавчера|недел[а-я]*|месяц[а-я]*|числ[оа]|выходн[а-я]*|через|кажд[а-я]*|ежедневно|ежемесячно|еженедельно|будн[а-я]*|\\d{1,2}-?(?:го|е)|\\d{1,2}[./]\\d{1,2}(?:[./]\\d{2,4})?|\\d{4}-\\d{2}-\\d{2}|(?:январ|феврал|март|апрел|июн|июл|август|сентябр|октябр|ноябр|декабр)[а-я]*|ма[яйе]|год[а-я]*|праздник[а-я]*|рождеств[а-я]*|наурыз[а-я]*',
);
const timeSaid = word(
  '\\d{1,2}|\\d{1,2}[:.]\\d{2}|час[а-я]*|полчаса|полдень|полночь|пол[а-я]{4,}|половин[еу]|один|дв[аеу]х?|тр[иё]х?|трех|четыр[а-я]+|пят[ьи]|шест[ьи]|сем[ьи]|вос[ье]м[ьи]|девят[ьи]|десят[ьи]|одиннадцат[ьи]|двенадцат[ьи]',
);
const partSaid = word('утра|утром|дня|дн[её]м|вечера|вечером|ночи|ночью');

const saidHours = (text: string) =>
  [...normalizeSpeech(text).text.matchAll(word(String.raw`(?:в|к|с|до|на)\s+([1-9]|1[01])(:\d{2})?`, 'giu'))].filter(([, hour, minutes]) => !minutes || Number(hour) <= 6).map(([, hour]) => Number(hour));

/**
 * Черновик модели проходит те же сомнения, что и правила: в `said` слова владельца, и всё, чего он не говорил, становится вопросом.
 */
function checkTask(action: TaskProposal, said: string, clock: Clock): Draft {
  const task = { ...action };
  const open: Open = {};
  const text = said.replaceAll('ё', 'е');
  const weekdays = weekdayPatterns.flatMap((pattern, index) => (word(pattern).test(text) ? [index + 1] : []));
  const hasOtherDay = otherDay.test(text);

  if (task.recurrence !== null && (task.date === null || (task.recurrence.until !== null && task.recurrence.until < task.date))) {
    task.recurrence = task.date === null ? task.recurrence : { ...task.recurrence, until: null };
  }
  if (task.startTime !== null && !timeSaid.test(text)) {
    task.startTime = null;
    task.endTime = null;
    open.time = true;
  }
  if (task.startTime !== null && !partSaid.test(text)) {
    const start = toMinutes(task.startTime);
    if (saidHours(said).includes(Math.floor(start / 60) % 12)) {
      const shift = start >= 720 ? 720 : 0;
      task.startTime = fromMinutes(start - shift);
      task.endTime = task.endTime === null ? null : fromMinutes(Math.max(start - shift + 15, toMinutes(task.endTime) - shift));
      open.bareHour = true;
    }
  }

  const isUnsaid = weekdays.length === 0 && !hasOtherDay;
  // Модель могла ошибиться в счёте дней: назван вторник, а дата среда.
  const isMiscounted = weekdays.length > 0 && !hasOtherDay && task.date !== null && !weekdays.includes(weekdayOf(task.date));
  if (task.recurrence === null && (task.date === null || isUnsaid || isMiscounted)) {
    task.date = null;
    open.day = 'any';
  }
  // Повтор без даты начинается с ближайшего подходящего дня, его найдёт запись.
  if (task.recurrence !== null) task.date ??= clock.today;
  const now = todayWeekday(clock);
  const isNamed = word('(?:эт|следующ|ближайш)[а-я]*').test(text);
  if (task.recurrence === null && task.date !== null && weekdays.includes(now) && !isNamed && !hasOtherDay && (task.date === clock.today || task.date === addDays(clock.today, 7))) {
    task.date = null;
    open.which = weekdayChoice(now, clock);
  }
  return { action: task, open };
}

export function draftsFromModel(actions: readonly Proposal[], phrases: readonly string[], clock: Clock): Draft[] {
  const said = phrases.join('\n');
  const text = said.toLowerCase().replaceAll('ё', 'е');
  return actions.map((action): Draft => {
    if (action.kind === 'task') return checkTask(action, said, clock);
    if (action.kind === 'note') {
      const name = action.folder?.toLowerCase().replaceAll('ё', 'е') ?? '';
      const isSaid = name !== '' && text.includes(name.length > 4 ? name.slice(0, -2) : name);
      return { action: { ...action, folder: isSaid ? action.folder : null }, open: {} };
    }
    if (action.kind === 'goal') {
      const isYearSaid = /20\d\d/.test(text) || word('год[ау]?').test(text);
      const isTargetSaid = action.target !== null && text.replace(/\s/g, '').includes(String(action.target).replace('.', ','));
      return { action: { ...action, year: isYearSaid ? action.year : null, target: isTargetSaid ? action.target : null, unit: isTargetSaid ? action.unit : '' }, open: {} };
    }
    if (action.kind === 'link') return { action: { ...action, url: action.url === null ? null : siteOf(action.url) }, open: {} };
    return { action, open: {} };
  });
}
