import { toMinutes, weekdayOf } from '@/lib/date';
import { capital, findFolders, toEvening, type Clock, type Context, type Draft, type Question } from './draft';
import { dayPart, isTimeOnly, isUnsure } from './guard';
import { askNight, cleanTitle, readPhrase, readTask, siteOf } from './rules';
import type { TaskProposal } from './schema';
import { allHours, word } from './speech';

/** Слова вокруг ответа: «давай лучше в пятницу». */
const around = /(?<![\p{L}\p{N}])(?:давай(?:те)?|лучше|наверное|ну|пусть|будет|можно|да|нет|тогда|это|на|в|во|думаю|хорошо|ок|именно|скорее|а|запиши|как|пожалуйста)(?![\p{L}\p{N}])/giu;
/** Ответ целиком состоит из таких слов. «заметка: купить хлеб» это не выбор «Заметка», а новая фраза. */
const only = (text: string, pattern: string) => {
  const rest = text.replace(word(pattern, 'giu'), '*');
  return rest.includes('*') && !/[\p{L}\p{N}]/u.test(rest.replace(around, ' '));
};
const no = 'нет|неа|не\\s+надо|не\\s+нужно|ничего|никакой|никак';
const isOnlyWhen = (title: string) => title.replace(dayPart, ' ').replace(around, '').replace(/[\s,.!–—-]/g, '') === '';

const withTask = (draft: Draft, change: Partial<TaskProposal>, open: Draft['open'] = {}): Draft =>
  draft.action.kind === 'task' ? { action: { ...draft.action, ...change }, open: { ...draft.open, ...open } } : draft;

const without = (draft: Draft, ...keys: (keyof Draft['open'])[]): Draft => {
  const open = { ...draft.open };
  for (const key of keys) delete open[key];
  return { ...draft, open };
};

/** «семь вечера», «часов в 5», «15 30» на вопрос о часе: предлога и порядка слов от ответа не ждём. */
function asClock(text: string, { id }: Question): string {
  const line = text.replace(word('часов\\s+(?=в\\s)|(?:где-то|примерно)\\s+(?=в\\s)', 'iu'), '').replace(/^\s*часов\s+/iu, '').trim();
  const isHour = id !== 'day' && new RegExp(`^(?:\\d{1,2}|${Object.keys(allHours).join('|')}|пол\\p{L}{4,}|половин[уае]|час)(?![\\p{L}\\p{N}])`, 'iu').test(line.replaceAll('ё', 'е'));
  return isHour ? `в ${line}` : line;
}

/** Час, названный без «утра» и «вечера», после «вечером» или «утром». `null`: так не говорят, спросим. */
function hourOfPart(part: string, hour: number): 'am' | 'pm' | null {
  if (/утр/.test(part)) return hour >= 4 ? 'am' : null;
  if (/вечер/.test(part)) return hour >= 4 ? 'pm' : null;
  if (/ноч/.test(part)) return hour <= 5 ? 'am' : hour >= 10 ? 'pm' : null;
  return hour <= 6 ? 'pm' : hour >= 10 ? 'am' : null;
}
const partRange = (part: string): [string, string] => (/утр/.test(part) ? ['04:00', '12:00'] : /вечер/.test(part) ? ['16:00', '24:00'] : /ноч/.test(part) ? ['00:00', '06:00'] : ['10:00', '18:00']);

/** Ответ со своим днём или временем: «в пятницу в 10 утра». `null`: это не ответ о времени. */
function mergeWhen(draft: Draft, question: Question, said: string, clock: Clock): Draft | null {
  if (draft.action.kind !== 'task') return null;
  // «нет, в 5»: ответ после «нет». Остальные отрицания это не выбор.
  const text = said.replace(/^\s*нет\s*[,.\s]\s*/iu, '');
  if (isUnsure(text)) return null;
  const line = question.id === 'day' && /^\d{1,2}$/.test(text.trim()) ? `${text} числа` : asClock(text, question);
  const answer = readTask(line, clock);
  if (answer === null || typeof answer === 'string' || answer.action.kind !== 'task' || !isOnlyWhen(answer.action.title)) return null;
  const { date, startTime, endTime, recurrence } = answer.action;
  const { which, bareHour, day, note, time } = answer.open;
  const hasDay = date !== null || which !== undefined || (day !== undefined && day !== 'any') || (day === 'any' && note !== undefined);
  const part = dayPart.exec(answer.action.title)?.[0].toLowerCase();
  if (!hasDay && startTime === null && !time) return null;

  let next = without(draft, 'note');
  if (hasDay) {
    next = without(next, 'day', 'which', 'pastOk', 'eveningDate');
    const spoken = date ?? which?.near;
    // «На следующей неделе» → «в среду»: среда из предложенных, а не ближайшая.
    const offered = question.id === 'day' && draft.open.day !== 'any' && spoken ? question.options.find(({ value }) => value !== 'none' && weekdayOf(value) === weekdayOf(spoken)) : undefined;
    next = withTask(next, { date: offered?.value ?? date, recurrence: recurrence ?? (next.action as TaskProposal).recurrence }, offered ? {} : { ...(which && { which }), ...(day && { day }), ...(note && { note }) });
  }
  if (startTime !== null) {
    const { title } = next.action as TaskProposal;
    const { maybeTime } = next.open;
    // «завтра утром пробежка» → «в 7»: слово из названия решает, утро ли это. «в 9» это время? → «в 16»: и то и другое час.
    const known = next.open.part ?? dayPart.exec(title)?.[0].toLowerCase() ?? '';
    const bare = title.replace(maybeTime?.text ?? '', ' ').replace(dayPart, ' ').replace(/\s+/g, ' ').trim();
    next = without(next, 'time', 'maybeTime', 'bareHour', 'pastOk', 'part');
    next = withTask(next, { startTime, endTime, title: capital(bare) || title }, bareHour ? { bareHour: true } : {});
    // «Каждый день в 7» → «в 8 вечера»: сегодняшний вечер ещё впереди.
    const { eveningDate } = next.open;
    if (!bareHour && eveningDate !== undefined) next = withTask(without(next, 'eveningDate'), toMinutes(startTime) >= clock.minutes ? { date: eveningDate } : {});
    const half = bareHour && known ? hourOfPart(known, Number(startTime.slice(0, 2))) : null;
    if (half && next.action.kind === 'task') next = { action: half === 'am' ? next.action : toEvening(next.action, next.open, clock), open: { ...next.open, bareHour: false } };
    return /ноч/.test(known) ? askNight(next) : next;
  }
  if (part) return withPart(next, part, clock);
  // У встречи без часа и так есть свой вопрос, а названное несуществующее время спрашиваем заново.
  return time && note ? withTask(next, {}, { time: true, note }) : next;
}

/** «сегодня вечером»: часть дня остаётся в том же черновике, дальше спросим час. */
function withPart(draft: Draft, part: string, clock: Clock): Draft {
  if (draft.action.kind !== 'task') return draft;
  const { startTime } = draft.action;
  if (startTime !== null && draft.open.bareHour) {
    const half = hourOfPart(part, Number(startTime.slice(0, 2)));
    if (half) {
      const next: Draft = { action: half === 'am' ? draft.action : toEvening(draft.action, draft.open, clock), open: { ...draft.open, bareHour: false } };
      return /ноч/.test(part) ? askNight(next) : next;
    }
  }
  const [from, to] = partRange(part);
  if (startTime !== null && !draft.open.bareHour && startTime >= from && startTime < to) return draft;
  return withTask(without(draft, 'bareHour', 'maybeTime', 'pastOk'), { startTime: null, endTime: null }, { time: true, part });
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
    case 'time': {
      // Часа нет, но «вечером» владелец сказал: слово не теряем.
      const title = action.kind === 'task' ? action.title : '';
      return withTask(without(clean, 'time', 'part'), { startTime: null, endTime: null, title: open.part ? `${title} ${open.part}` : title });
    }
    case 'day':
      return withTask(value === 'none' ? without(clean, 'day', 'time') : without(clean, 'day'), { date: value === 'none' ? null : value });
    case 'which': {
      if (!open.which) return null;
      const isNear = value === 'near';
      // «Уже прошло» сказано в самом вопросе: второй раз не спрашиваем. Но если время ещё неясно, вопрос впереди.
      return withTask(without(clean, 'which'), { date: isNear ? open.which.near : open.which.next }, isNear && !open.bareHour && question.text.includes('уже прош') ? { pastOk: true } : {});
    }
    case 'half':
      if (action.kind !== 'task') return null;
      return { action: value === 'pm' ? toEvening(action, open, clock) : action, open: { ...clean.open, bareHour: false } };
    case 'past':
      if (value === 'cancel') return 'cancel';
      return value === 'ok' ? withTask(clean, {}, { pastOk: true }) : withTask(clean, { date: value });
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
  const { action, open } = draft;
  /** «утра» и «не утра»: выбор одного из двух, в том числе от противного. */
  const either = (first: [string, string], second: [string, string], extra = ''): Draft | 'cancel' | null => {
    const deny = (pattern: string) => `не\\s+(?:в\\s+|на\\s+)?(?:${pattern})`;
    const denied = (pattern: string) => word(deny(pattern)).test(text);
    const said = (pattern: string) => word(pattern).test(text.replace(word(deny(pattern), 'giu'), ' '));
    if (!only(text, [deny(`${first[1]}|${second[1]}`), first[1], second[1], extra].filter(Boolean).join('|'))) return null;
    const isFirst = (said(first[1]) || denied(second[1])) && !denied(first[1]);
    const isSecond = (said(second[1]) || denied(first[1])) && !denied(second[1]);
    return isFirst === isSecond ? null : pick(isFirst ? first[0] : second[0]);
  };

  switch (question.id) {
    case 'section': {
      const found = (
        [['note', 'заметк[а-я]*'], ['goal', 'цел[ьи](?:\\s+на\\s+год)?'], ['habit', 'привычк[а-я]*'], ['project', 'проект'], ['link', 'ярлык|ссылк[а-я]*'], ['task', 'дел[оа]|задач[а-я]*|план|расписание']] as const
      ).filter(([, pattern]) => only(text, pattern));
      return found.length === 1 && found[0] ? pick(found[0][0]) : null;
    }
    case 'title': {
      if (only(text, no)) return 'cancel';
      if (isTimeOnly(text)) return null;
      if (only(text, 'не\\s+знаю|не\\s+помню|потом|неважно|что-нибудь')) return null;
      const reading = readPhrase(text, context);
      if (reading.type === 'say') return null;
      if (action.kind === 'note') return { action: { ...action, text: capital(text.trim()) }, open: without(draft, 'note').open };
      if (action.kind === 'task') {
        // Название проходит тот же допуск, что и целая фраза.
        const read = isUnsure(text) ? null : readTask(text, clock);
        if (read === null || typeof read === 'string' || read.action.kind !== 'task' || read.open.maybeTime) return null;
        const { title } = read.action;
        const asksTime = action.startTime === null && read.open.time === true;
        return title ? { action: { ...action, title }, open: { ...without(draft, 'note').open, ...(asksTime && { time: true }) } } : null;
      }
      const title = cleanTitle(text);
      return title ? { action: { ...action, title }, open: without(draft, 'note').open } : null;
    }
    case 'url': {
      const url = siteOf(text);
      return url && action.kind === 'link' ? { action: { ...action, url }, open: {} } : null;
    }
    case 'isTime':
      if (only(text, 'нет|не\\s+время|(?:часть\\s+)?названи[а-я]*')) return pick('no');
      if (only(text, 'да|время|ага|верно')) return pick('yes');
      return /^\s*нет/iu.test(text) ? null : mergeWhen(draft, question, text, clock);
    case 'time':
      if (only(text, 'без\\s+времени|неважно|не\\s+важно|не\\s+знаю|весь\\s+день|нет')) return pick('none');
      return mergeWhen(draft, question, text, clock);
    case 'day': {
      const isFree = question.options.some(({ value }) => value === 'none');
      if (isFree && only(text, 'без\\s+даты|неважно|не\\s+важно|пока\\s+не\\s+знаю|не\\s+знаю|потом|когда-нибудь')) return pick('none');
      return mergeWhen(draft, question, text, clock);
    }
    case 'which': {
      if (open.which?.isNight) {
        const { near, next } = open.which;
        const day = /^\D*(\d{1,2})\D*$/.exec(text)?.[1];
        const found = [near, next].findIndex((date) => day !== undefined && Number(date.slice(8)) === Number(day));
        if (found >= 0 && isTimeOnly(text) && !isUnsure(text)) return pick(found === 0 ? 'near' : 'next');
        return either(['near', 'перв[а-я]+'], ['next', 'втор[а-я]+|следующ[а-я]*'], 'ночь');
      }
      if (open.which?.weekday === undefined) {
        return either(['near', 'прошедш[а-я]*|эт(?:от|о|а)'], ['next', 'следующ[а-я]*|будущ[а-я]*'], 'год[ау]?|дата|день') ?? mergeWhen(draft, question, text, clock);
      }
      const days = 'понедельник|вторник|сред[ау]|четверг|пятниц[ау]|суббот[ау]|воскресенье';
      return either(['near', 'эт(?:от|а|у|о|ой|ом)|сегодня'], ['next', 'следующ[а-я]*|через\\s+неделю'], days) ?? mergeWhen(draft, question, text, clock);
    }
    case 'half':
      return either(['am', 'утр[а-я]*|ноч[а-я]*'], ['pm', 'дн[её]м|дня|вечер[а-я]*']) ?? mergeWhen(draft, question, text, clock);
    case 'past': {
      const merged = mergeWhen(draft, question, text, clock);
      // «Сегодня» это согласие, а не новый день.
      if (merged?.action.kind === 'task' && action.kind === 'task' && (merged.action.date !== action.date || merged.action.startTime !== action.startTime)) return merged;
      if (only(text, `${no}|не\\s+записывай`)) return 'cancel';
      return only(text, 'да|вс[её]\\s+равно|сегодня|ок|записывай|запиши|ага') ? pick('ok') : null;
    }
    case 'folder':
    case 'folderChoice': {
      if (only(text, 'без\\s+папки|никуда|нет|не\\s+надо|неважно|не\\s+важно')) return pick('none');
      const name = text.replace(/^\s*нет[,\s]+/iu, '').replace(word('в|во|папк[ауе]', 'giu'), ' ').replace(/[.!]+$/, '').trim();
      const found = isUnsure(name) ? [] : findFolders(folders, name);
      return found.length === 1 && found[0] ? pick(found[0].id) : null;
    }
    case 'goalYear': {
      const year = /(?<!\d)20\d\d(?!\d)/.exec(text)?.[0];
      if (year && only(text, '20\\d\\d|год[ау]?')) return pick(year);
      const current = Number(clock.today.slice(0, 4));
      return either([String(current), 'эт(?:от|ом)|текущ[а-я]*'], [String(current + 1), 'следующ[а-я]*'], 'год[ау]?');
    }
    case 'habitDays': {
      const days = [text, `каждый ${text}`].map((line) => readTask(line, clock)).find((read) => read !== null && typeof read === 'object' && read.action.kind === 'task' && read.action.recurrence !== null);
      if (!days || typeof days === 'string' || days.action.kind !== 'task' || !isOnlyWhen(days.action.title)) return null;
      const rule = days.action.recurrence;
      if (!rule || rule.interval !== 1 || rule.freq === 'monthly') return null;
      return pick(rule.freq === 'daily' ? '1234567' : rule.weekdays.join(''));
    }
    case 'habitTime':
      if (only(text, 'привычк[а-я]*|без\\s+времени')) return pick('habit');
      return only(text, 'дел[оа]|повтор[а-я]*|с\\s+временем|с\\s+повтором') ? pick('task') : null;
    default:
      return null;
  }
}
