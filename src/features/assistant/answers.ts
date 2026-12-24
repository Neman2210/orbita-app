import { addDays, weekdayOf } from '@/lib/date';
import { capital, findFolders, toEvening, type Clock, type Context, type Draft, type Question } from './draft';
import { cleanTitle, readTask, siteOf } from './rules';
import type { TaskProposal } from './schema';
import { word } from './speech';

const has = (text: string, pattern: string) => word(pattern).test(text);
/** Слова вокруг ответа: «давай лучше в пятницу». */
const around = /(?<![\p{L}\p{N}])(?:давай|лучше|наверное|ну|пусть|будет|можно|да|нет|тогда|это|на|в|думаю|хорошо|ок|именно|скорее)(?![\p{L}\p{N}])/giu;
const isOnlyWhen = (title: string) => title.replace(around, '').replace(/[\s,.!–—-]/g, '') === '';

const withTask = (draft: Draft, change: Partial<TaskProposal>, open: Draft['open'] = {}): Draft =>
  draft.action.kind === 'task' ? { action: { ...draft.action, ...change }, open: { ...draft.open, ...open } } : draft;

const without = (draft: Draft, ...keys: (keyof Draft['open'])[]): Draft => {
  const open = { ...draft.open };
  for (const key of keys) delete open[key];
  return { ...draft, open };
};

/** Ответ со своим днём или временем: «в пятницу в 10 утра». `null`: это не ответ о времени. */
function mergeWhen(draft: Draft, question: Question, text: string, clock: Clock): Draft | null {
  if (draft.action.kind !== 'task') return null;
  const number = /^\d{1,2}$/.test(text.trim());
  const answer = readTask(number ? (question.id === 'day' ? `${text} числа` : `в ${text}`) : text, clock);
  if (answer === null || typeof answer === 'string' || answer.action.kind !== 'task' || !isOnlyWhen(answer.action.title)) return null;
  const { date, startTime, endTime, recurrence } = answer.action;
  const { which, bareHour, day, note, time } = answer.open;
  const hasDay = date !== null || which !== undefined || (day !== undefined && day !== 'any') || (day === 'any' && note !== undefined);
  if (!hasDay && startTime === null && !time) return null;

  let next = without(draft, 'note');
  if (hasDay) {
    next = without(next, 'day', 'which', 'pastOk');
    const spoken = date ?? which?.near;
    // «На следующей неделе» → «в среду»: среда из предложенных, а не ближайшая.
    const offered = question.id === 'day' && draft.open.day !== 'any' && spoken ? question.options.find(({ value }) => value !== 'none' && weekdayOf(value) === weekdayOf(spoken)) : undefined;
    next = withTask(next, { date: offered?.value ?? date, recurrence: recurrence ?? (next.action as TaskProposal).recurrence }, offered ? {} : { ...(which && { which }), ...(day && { day }), ...(note && { note }) });
  }
  if (startTime !== null) {
    next = without(next, 'time', 'maybeTime', 'bareHour', 'pastOk');
    next = withTask(next, { startTime, endTime }, bareHour ? { bareHour: true } : {});
  } else if (time) next = withTask(next, {}, { time: true, ...(note && { note }) });
  return next;
}

/** Выбор кнопкой. `cancel`: не записывать. */
export function choose(draft: Draft, question: Question, value: string, { clock, folders }: Context): Draft | 'cancel' | null {
  const { action, open } = draft;
  const clean = without(draft, 'note');
  switch (question.id) {
    case 'section': {
      const title = action.kind === 'task' ? action.title : '';
      const rest = without(clean, 'section');
      if (value === 'task') return rest;
      if (value === 'note') return { action: { kind: 'note', text: title, folder: null }, open: {} };
      if (value === 'goal') return { action: { kind: 'goal', title, year: null, target: null, unit: '' }, open: {} };
      if (value === 'habit') return { action: { kind: 'habit', title, weekdays: null, timesPerDay: 1 }, open: {} };
      if (value === 'project') return { action: { kind: 'project', title }, open: {} };
      return value === 'link' ? { action: { kind: 'link', title: '', url: open.section?.withLink ?? null }, open: {} } : null;
    }
    case 'isTime': {
      if (action.kind !== 'task' || !open.maybeTime) return null;
      const rest = without(clean, 'maybeTime');
      if (value === 'no') return rest;
      const { text, hour } = open.maybeTime;
      const start = `${String(hour % 24).padStart(2, '0')}:00`;
      const title = cleanTitle(action.title.replace(text, ' '));
      return withTask(rest, { title, startTime: start, endTime: null }, hour >= 1 && hour <= 11 ? { bareHour: true } : {});
    }
    case 'time':
      return withTask(without(clean, 'time'), { startTime: null, endTime: null });
    case 'day':
      return withTask(without(clean, 'day'), { date: value === 'none' ? null : value });
    case 'which': {
      if (!open.which) return null;
      const isNear = value === 'near';
      // «Уже прошло» сказано в самом вопросе: второй раз не спрашиваем. Но если время ещё неясно, вопрос впереди.
      return withTask(without(clean, 'which'), { date: isNear ? open.which.near : open.which.next }, isNear && !open.bareHour && question.text.includes('уже прош') ? { pastOk: true } : {});
    }
    case 'half':
      if (action.kind !== 'task') return null;
      return { action: value === 'pm' ? toEvening(action, clock) : action, open: { ...clean.open, bareHour: false } };
    case 'past':
      if (value === 'cancel') return 'cancel';
      return value === 'tomorrow' ? withTask(clean, { date: addDays(clock.today, 1) }) : withTask(clean, {}, { pastOk: true });
    case 'folder':
    case 'folderChoice':
      return { action, open: { ...clean.open, folderId: folders.some(({ id }) => id === value) ? value : null } };
    case 'goalYear':
      return action.kind === 'goal' ? { action: { ...action, year: Number(value) }, open: clean.open } : null;
    case 'habitDays':
      return action.kind === 'habit' ? { action: { ...action, weekdays: [...value].map(Number) }, open: clean.open } : null;
    case 'habitTime': {
      if (action.kind !== 'habit' || !open.habitTime) return null;
      if (value === 'habit') return without(clean, 'habitTime', 'bareHour');
      const task = open.habitTime;
      return { action: task, open: { ...(open.bareHour && { bareHour: true }), ...(task.date === null && { day: 'any' }) } };
    }
    default:
      return null;
  }
}

/** Ответ словами. `null`: это не ответ на такой вопрос. */
export function readAnswer(draft: Draft, question: Question, text: string, context: Context): Draft | 'cancel' | null {
  const { clock, folders } = context;
  const pick = (value: string) => choose(draft, question, value, context);
  const byLabel = question.options.find(({ label }) => label.toLowerCase() === text.trim().toLowerCase().replace(/[.!]+$/, ''));
  if (byLabel) return pick(byLabel.value);
  const { action } = draft;
  const isShort = text.trim().split(/\s+/).length <= 4;

  switch (question.id) {
    case 'section': {
      if (!isShort) return null;
      const found = (
        [['note', 'заметк[а-я]*'], ['goal', 'цел[ьи]'], ['habit', 'привычк[а-я]*'], ['project', 'проект'], ['link', 'ярлык|ссылк[а-я]*'], ['task', 'дел[оа]|задач[а-я]*|план|расписание']] as const
      ).filter(([, pattern]) => has(text, pattern));
      if (found.length === 1 && found[0]) return pick(found[0][0]);
      return null;
    }
    case 'title': {
      const title = cleanTitle(text);
      if (!title) return null;
      const next = action.kind === 'note' ? { ...action, text: capital(text.trim()) } : { ...action, title };
      return { action: next, open: without(draft, 'note').open };
    }
    case 'url': {
      const url = siteOf(text);
      return url && action.kind === 'link' ? { action: { ...action, url }, open: {} } : null;
    }
    case 'isTime':
      if (isShort && has(text, 'не|нет|названи[а-я]*')) return pick('no');
      if (isShort && has(text, 'да|время|ага|верно')) return pick('yes');
      return mergeWhen(draft, question, text, clock);
    case 'time':
      if (isShort && has(text, 'без\\s+времени|неважно|не\\s+важно|не\\s+знаю|весь\\s+день')) return pick('none');
      return mergeWhen(draft, question, text, clock);
    case 'day': {
      const isFree = question.options.some(({ value }) => value === 'none');
      if (isFree && isShort && has(text, 'без\\s+даты|неважно|не\\s+важно|не\\s+знаю|потом|когда-нибудь|пока\\s+не\\s+знаю')) return pick('none');
      return mergeWhen(draft, question, text, clock);
    }
    case 'which':
      if (isShort && has(text, 'следующ[а-я]*|не\\s+сегодня|не\\s+эт[а-я]*|через\\s+неделю')) return pick('next');
      if (isShort && has(text, 'эт(?:от|а|у|о|ой|ом)|сегодня')) return pick('near');
      return mergeWhen(draft, question, text, clock);
    case 'half': {
      const isMorning = isShort && has(text, 'утр[а-я]*|ноч[а-я]*');
      const isEvening = isShort && has(text, 'дн[её]м|дня|вечер[а-я]*|после\\s+обеда');
      if (!/\d/.test(text) && isMorning !== isEvening) return pick(isMorning ? 'am' : 'pm');
      return mergeWhen(draft, question, text, clock);
    }
    case 'past': {
      const merged = mergeWhen(draft, question, text, clock);
      // «Сегодня» это согласие, а не новый день.
      if (merged?.action.kind === 'task' && action.kind === 'task' && (merged.action.date !== action.date || merged.action.startTime !== action.startTime)) return merged;
      if (isShort && has(text, 'не|нет')) return 'cancel';
      if (isShort && has(text, 'да|вс[её]\\s+равно|сегодня|ок|записывай|запиши|ага')) return pick('ok');
      return null;
    }
    case 'folder':
    case 'folderChoice': {
      if (isShort && has(text, 'без\\s+папки|никуда|нет|не\\s+надо|неважно')) return pick('none');
      const found = findFolders(folders, text.replace(word('в|во|папк[ауе]'), ' ').replace(/[.!]+$/, '').trim());
      return found.length === 1 && found[0] ? pick(found[0].id) : null;
    }
    case 'goalYear': {
      if (!isShort) return null;
      const year = /(?<!\d)20\d\d(?!\d)/.exec(text)?.[0];
      if (year) return pick(year);
      const current = Number(clock.today.slice(0, 4));
      if (has(text, 'следующ[а-я]*')) return pick(String(current + 1));
      return has(text, 'эт(?:от|ом)|текущ[а-я]*') ? pick(String(current)) : null;
    }
    case 'habitDays': {
      const days = [text, `каждый ${text}`].map((line) => readTask(line, clock)).find((read) => read !== null && typeof read === 'object' && read.action.kind === 'task' && read.action.recurrence !== null);
      if (!days || typeof days === 'string' || days.action.kind !== 'task' || !isOnlyWhen(days.action.title)) return null;
      const rule = days.action.recurrence;
      if (!rule || rule.interval !== 1 || rule.freq === 'monthly') return null;
      return pick(rule.freq === 'daily' ? '1234567' : rule.weekdays.join(''));
    }
    case 'habitTime':
      if (isShort && has(text, 'привычк[а-я]*|без\\s+времени')) return pick('habit');
      return isShort && has(text, 'дел[оа]|повтор[а-я]*|с\\s+временем') ? pick('task') : null;
    default:
      return null;
  }
}
