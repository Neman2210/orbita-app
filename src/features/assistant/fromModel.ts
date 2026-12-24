import { addDays, fromMinutes, toMinutes, weekdayOf } from '@/lib/date';
import { todayWeekday, weekdayChoice, type Clock, type Draft, type Open } from './draft';
import { isChange, isQuestion, isUnsure } from './guard';
import { readTask, siteOf } from './rules';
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
/** Часы, названные без «утра» и «вечера». У каждой записи смотрим на её час: «в 9 утра врач, в 9 кино». */
function bareHours(text: string): number[] {
  const found = [...normalizeSpeech(text).text.matchAll(word(String.raw`(?:в|к|с|до|на)\s+([1-9]|1[01])(:\d{2})?(?:\s*(?:часов|часа|час|ч))?(\s*(?:утра|дня|вечера|ночи))?`, 'giu'))];
  return found.filter(([, hour, minutes, part]) => !part && (!minutes || Number(hour) <= 6)).map(([, hour]) => Number(hour));
}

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
  if (task.startTime !== null) {
    const start = toMinutes(task.startTime);
    if (bareHours(said).includes(Math.floor(start / 60) % 12)) {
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

const stems = (text: string) => (text.toLowerCase().replaceAll('ё', 'е').match(/[\p{L}\p{N}]{3,}/gu) ?? []).map((item) => item.slice(0, Math.max(3, Math.min(5, item.length - 2))));
/** Название собрано из слов владельца. */
const isFromWords = (title: string, said: string) => {
  const known = stems(said);
  return stems(title).every((stem) => known.some((other) => other.startsWith(stem) || stem.startsWith(other)));
};

/** День, время и повтор, которые наш разбор сам прочёл в тех же словах. `null`: разобрать фразу целиком не вышло. */
function confirmed(action: TaskProposal, said: string, clock: Clock): Draft | null {
  if (isUnsure(said) || isChange(said) || isQuestion(said)) return null;
  const ours = readTask(said.replace(/[\n,]+/g, ' '), clock);
  if (ours === null || typeof ours === 'string' || ours.action.kind !== 'task' || ours.open.maybeTime) return null;
  const { date, startTime, endTime, recurrence } = ours.action;
  const { which, bareHour, day } = ours.open;
  const isSameDay = date === action.date || (which !== undefined && (action.date === which.near || action.date === which.next)) || (day !== undefined && action.date === null);
  const isSameTime = startTime === action.startTime || (bareHour === true && startTime !== null && action.startTime !== null && toMinutes(action.startTime) - toMinutes(startTime) === 720);
  const isSameEnd = action.endTime === null || action.endTime === endTime || bareHour === true;
  if (!isSameDay || !isSameTime || !isSameEnd || JSON.stringify(recurrence) !== JSON.stringify(action.recurrence)) return null;
  // Время наше, со всеми его сомнениями, от модели только название.
  return { action: { ...ours.action, title: action.title }, open: ours.open };
}

/** Записи модели. Чего наш разбор не подтвердил, то сначала показываем: `confirm`. */
export function draftsFromModel(actions: readonly Proposal[], phrases: readonly string[], clock: Clock): Draft[] {
  const said = phrases.join('\n');
  const text = said.toLowerCase().replaceAll('ё', 'е');
  const isDoubtful = isUnsure(said) || isChange(said) || isQuestion(said);
  const shown = (draft: Draft): Draft => ({ ...draft, open: { ...draft.open, confirm: true } });
  const plain = (draft: Draft, title: string) => (isDoubtful || !isFromWords(title, said) ? shown(draft) : draft);
  return actions.map((action): Draft => {
    if (action.kind === 'task') {
      const sure = actions.length === 1 && isFromWords(action.title, said) ? confirmed(action, said, clock) : null;
      return sure ?? shown(checkTask(action, said, clock));
    }
    if (action.kind === 'note') {
      const name = action.folder?.toLowerCase().replaceAll('ё', 'е') ?? '';
      const isSaid = name !== '' && text.includes(name.length > 4 ? name.slice(0, -2) : name);
      return plain({ action: { ...action, folder: isSaid ? action.folder : null }, open: {} }, action.text);
    }
    if (action.kind === 'goal') {
      const isYearSaid = /20\d\d/.test(text) || word('год[ау]?|году').test(text);
      const isTargetSaid = action.target !== null && (text.replace(/(\d)\s(?=\d)/g, '$1').match(/\d+(?:[.,]\d+)?/g) ?? []).some((item) => Number(item.replace(',', '.')) === action.target);
      return shown({ action: { ...action, year: isYearSaid ? action.year : null, target: isTargetSaid ? action.target : null, unit: isTargetSaid ? action.unit : '' }, open: {} });
    }
    if (action.kind === 'link') {
      // Адрес только из слов владельца: придуманный модель могла и перепутать, и подменить.
      const url = action.url === null ? null : siteOf(action.url);
      return plain({ action: { ...action, url: url !== null && url === siteOf(said) ? url : null }, open: {} }, action.title);
    }
    // У привычки модель сама выбрала дни.
    return action.kind === 'habit' ? shown({ action, open: {} }) : plain({ action, open: {} }, action.title);
  });
}
