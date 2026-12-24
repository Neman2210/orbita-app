import { parseLine, type ParsedLine } from '@/features/planner';
import { addDays, parseIsoDate, toIsoDate, weekdayOf, type IsoDate } from '@/lib/date';
import { capital, findFolders, todayWeekday, weekdayChoice, type Clock, type Context, type Draft, type Open } from './draft';
import { maxActions, type TaskProposal } from './schema';
import { dayPart, eventNoun, hasLeftover, isChange, isQuestion, isRemark, isTimeOnly, isUnsure, isVagueTime, looseHour, meeting } from './guard';
import { allHours, normalizeSpeech, word } from './speech';

/**
 * Разбор фразы на устройстве. Главное правило: сомневаемся, значит `unclear` или вопрос в `open`, а не догадка.
 */
export type Reading =
  /** `own`: фраза закончена сама по себе (есть раздел или время), а не ответ на прошлый вопрос. */
  | { type: 'drafts'; drafts: Draft[]; own: boolean }
  /** Записывать нечего, но ответ понятен. `again`: вернуть фразу в поле, её стоит поправить. */
  | { type: 'say'; text: string; again?: boolean }
  | { type: 'unclear' };

const unclear: Reading = { type: 'unclear' };
const end = String.raw`(?![\p{L}\p{N}])`;
const starts = (pattern: string) => new RegExp(`^(?:${pattern})${end}`, 'iu');

const filler = starts('пожалуйста|слушай|так|ну|давай|а|и|ещ[её]|эй|орбита|привет|окей');
const command = starts('запиши|записать|добавь|добавить|создай|создать|сделай|заведи|завести|поставь|поставить|внеси|запланируй|занеси|сохрани|начни');
const adding = starts('мне|нам|пожалуйста|ещ[её]|нов(?:ая|ую|ый|ое)');
const reminder = starts('напомни(?:ть)?|надо|нужно|необходимо|не\\s+забыть|не\\s+забудь');
const hello = /^(?:привет|здравствуй(?:те)?|спасибо|помощь|help|что\s+ты\s+умеешь)[\s!.?]*$/iu;

export const help =
  'Скажи, что записать: «встреча в пятницу в 15:00», «заметка: идея для ролика», «цель прочитать 24 книги», «привычка зарядка по будням», «создай проект Сайт», «ярлык youtube.com».';
const onlyAdds = 'Я только добавляю записи. Изменить или удалить можно в самом разделе.';

/** Снимает слова `pattern` с начала, сколько бы их ни было. */
function strip(text: string, ...patterns: RegExp[]): string {
  let rest = text.trim();
  for (let changed = true; changed; ) {
    const before = rest;
    for (const pattern of patterns) rest = rest.replace(pattern, '').replace(/^[\s,:;.!–—-]+/, '');
    changed = rest !== before;
  }
  return rest;
}

const titleFiller = starts(
  String.raw`у\s+меня|мне|меня|я|надо|нужно|необходимо|будет|есть|запланирован[аоы]?|намечен[аоы]?|пожалуйста|напомни(?:ть)?|запиши|добавь|что|чтобы|про\s+то,?\s+что|о\s+том,?\s+что`,
);
/** «не забыть купить молоко» → «Купить молоко», но «не забыть паспорт» остаётся целиком. */
const forget = /^не\s+забы?[уд]?[тд]ь\s+(?=\p{L}+(?:ть|ти|чь|ться|тись)(?![\p{L}\p{N}]))/iu;
/** «у меня встреча» → «Встреча». */
export const cleanTitle = (text: string): string =>
  capital(strip(text, titleFiller, forget).replace(word(String.raw`у\s+меня(?:\s+(?:будет|есть))?`), ' ').replace(/[\s,]*(?:пожалуйста|спасибо)[\s.!]*$/iu, '').replace(/\s+/g, ' ').replace(/^[\s,.;:–—-]+|[\s,;:.–—-]+$/g, ''));

const chatty = word('бы|может|подумал[аи]?|думаю|хорошо\\s+бы|надо\\s+бы|наверное|может\\s+быть|как-нибудь|если|хочу|хотел[аи]?|хотелось|кстати|короче|кажется|вроде|либо');
const infinitive = /^\p{L}+(?:ть|ти|чь|ться|тись|чься)(?![\p{L}\p{N}])/iu;

const lower = (text: string) => text.toLowerCase().replaceAll('ё', 'е');

const taskOf = (title: string, parsed?: ParsedLine): TaskProposal => ({
  kind: 'task',
  title,
  date: parsed?.date ?? null,
  startTime: parsed?.startTime ?? null,
  endTime: parsed?.endTime ?? null,
  recurrence: parsed?.recurrence ?? null,
});

/** «врач и купить хлеб»: дел два, а час один. */
const hasSecondDeed = (title: string) => /\s(?:и|а)\s+\p{L}+(?:ть|ти|чь|ться|тись)(?![\p{L}\p{N}])/iu.test(title);
/** «создай проект и добавь задачу»: вторая просьба внутри первой. */
const secondCommand = word(String.raw`(?:и|а)\s+(?:запиши|добавь|создай|сделай|заведи|поставь|внеси|запланируй|напомни|сохрани)`);

/** Дело или встреча. Строка: почему нельзя. `null`: понято не всё. */
export function readTask(input: string, clock: Clock): Draft | string | null {
  const speech = normalizeSpeech(input);
  let text = speech.text;
  const open: Open = {};
  if (word('следующ[а-я]+\\s+выходн[а-я]+').test(text)) return null;
  for (const [pattern, day] of [
    [word(String.raw`(?:в|на)\s+(?:эти\s+|этих\s+)?выходны[ех]`), 'weekend'],
    [word(String.raw`на\s+этой\s+неделе`), 'thisWeek'],
  ] as const) {
    if (!pattern.test(text)) continue;
    text = text.replace(pattern, ' ').replace(/\s+/g, ' ').trim();
    open.day = day;
  }

  if (isVagueTime(text)) return null;
  let parsed = parseLine(text, clock);
  const notes: string[] = [];
  // Неверные дату и время вынимаем и спрашиваем заново, остальное остаётся понятым.
  for (let left = 2; left > 0 && parsed.wrong; left--) {
    const { about, text: part } = parsed.wrong;
    const from = lower(text).indexOf(part);
    if (!part || from < 0) return parsed.problem ?? null;
    notes.push(parsed.problem ?? '');
    text = `${text.slice(0, from)} ${text.slice(from + part.length)}`.replace(/\s+/g, ' ').trim();
    if (about === 'date') open.day = 'any';
    else open.time = true;
    parsed = parseLine(text, clock);
  }
  if (parsed.problem && parsed.title) return parsed.problem;
  if (parsed.hint) return null;
  if (notes.length > 0) open.note = notes.join('. ');

  const { said, startTime } = parsed;
  const title = cleanTitle(parsed.title);
  if (startTime !== null && hasSecondDeed(title)) return null;
  if (hasLeftover(title) || word('привычк[а-я]*').test(title)) return null;
  const loose = looseHour.exec(title);
  // «в 9 утра и в 18:00 таблетки»: времени два, а записали бы одно.
  if (startTime !== null && (loose || dayPart.test(title))) return null;
  // «завтра 15 встреча», «каждую пятницу футбол до нового года».
  if (startTime === null && (/^\d{1,2}$/.test(title) || (/^\d{1,2}\s/.test(title) && eventNoun.test(title)))) return null;
  if (parsed.recurrence !== null && word('до|с|со|начиная').test(title) && word('год[ауе]?|лет[аоу]|каникул[а-я]*|сесси[а-я]*').test(title)) return null;
  const action = taskOf(title, parsed);
  if (startTime !== null) {
    delete open.time;
    if (said.bareHour || (speech.isHalf && !startTime.startsWith('12'))) open.bareHour = true;
  } else if (loose) {
    const hour = allHours[lower(loose[1] ?? '')] ?? Number(loose[1]);
    if (hour <= 24) open.maybeTime = { text: loose[0], hour };
  } else if (dayPart.test(title) || (meeting.test(title) && !infinitive.test(title))) open.time = true;

  if (said.day === 'none' || said.day === 'week') {
    // Разбор planner подставил бы сегодня, завтра или понедельник.
    action.date = null;
    open.day ??= said.day === 'week' ? 'week' : 'any';
  } else if (said.day === 'weekday' && parsed.date !== null) {
    if (open.day === 'thisWeek') delete open.day;
    const weekday = weekdayOf(parsed.date);
    const now = todayWeekday(clock);
    const choice = weekdayChoice(weekday, clock);
    if (said.which === 'this' && weekday === now) action.date = clock.today;
    else if (said.which !== 'next' && (weekday === now || (said.which === 'this' && weekday < now))) {
      action.date = null;
      open.which = choice;
    }
  } else if (open.day !== undefined && open.day !== 'any') return null;
  else delete open.day;
  if (said.day === 'date' && action.date !== null) {
    const near = passedTwin(text, action.date, clock.today);
    if (near !== null) {
      open.which = { near, next: action.date };
      action.date = null;
    }
  }
  // «раз в неделю убираться»: planner взял бы сегодняшний день недели.
  if (parsed.recurrence?.freq === 'weekly' && !word('(?:пн|вт|ср|чт|пт|сб|вс)|(?:понедельник|вторник|сред|четверг|пятниц|суббот|воскресень|будн|выходн)[а-я]*').test(text)) {
    action.recurrence = { ...parsed.recurrence, weekdays: [] };
    action.date = null;
    open.day = 'weekly';
  }
  if (action.recurrence !== null && action.date !== null && open.bareHour) {
    // Разбор тех же слов в начале дня: названное начало останется, а подставленное «завтра» станет «сегодня».
    const { date } = parseLine(text, { ...clock, minutes: 0 });
    if (date !== null && date !== action.date) open.eveningDate = date;
  }
  return word('ночью').test(input) ? askNight({ action, open }) : { action, open };
}

/** «завтра ночью в 2»: это ночь на завтра или на послезавтра. */
export function askNight(draft: Draft): Draft {
  const { action, open } = draft;
  if (action.kind !== 'task' || action.date === null || action.startTime === null || action.startTime >= '06:00' || action.recurrence !== null || open.bareHour) return draft;
  return { action: { ...action, date: null }, open: { ...open, which: { isNight: true, near: action.date, next: addDays(action.date, 1) } } };
}

/** «23 декабря», сказанное 24-го: planner берёт следующий год, но вчера ближе. Год назван: спрашивать не о чем. */
function passedTwin(text: string, date: IsoDate, today: IsoDate): IsoDate | null {
  if (/(?:20\d\d|\d\.\d{2}\.\d{2})(?!\d)/.test(text) || date <= today) return null;
  const back = parseIsoDate(date);
  const byMonth = !word('\\d{1,2}(?:-?го|-?е)?\\s+(?:январ|феврал|март|мар|апр|ма[йя]|июн|июл|авг|сен|окт|ноя|дек)[а-я]*|\\d{1,2}[./]\\d{2}').test(text);
  const day = back.getDate();
  if (byMonth) back.setMonth(back.getMonth() - 1);
  else back.setFullYear(back.getFullYear() - 1);
  // 31 числа или 29 февраля раньше не было.
  if (back.getDate() !== day) return null;
  const near = toIsoDate(back);
  const distance = (from: IsoDate, to: IsoDate) => parseIsoDate(to).getTime() - parseIsoDate(from).getTime();
  return near < today && distance(near, today) <= distance(today, date) ? near : null;
}

const isDated = ({ action, open }: Draft) =>
  action.kind === 'task' && (action.date !== null || action.startTime !== null || open.which !== undefined || (open.time === true && open.note !== undefined) || (open.day !== undefined && (open.day !== 'any' || open.note !== undefined)));

const urlPattern = /(?:https?:\/\/)(?:[^\s,«»"]+)|(?<![\p{L}\p{N}@])(?:[\p{L}\p{N}-]+\.)+(?:[a-z]{2,}|рф|қаз)(?![\p{L}\p{N}])(?::\d+)?(?:\/[^\s,«»"]*)?/iu;

/** Адрес сайта: только http и https, без логина внутри. */
export function siteOf(text: string): string | null {
  const found = urlPattern.exec(text)?.[0].replace(/[.!?)]+$/, '');
  if (!found) return null;
  const value = /^https?:\/\//i.test(found) ? found : `https://${found}`;
  if (!URL.canParse(value)) return null;
  const { href, hostname, username, password } = new URL(value);
  return hostname.includes('.') && !username && !password ? href : null;
}

const markers = {
  note: starts(String.raw`(?:в\s+)?заметк[аиуе]`),
  goal: starts(String.raw`(?:в\s+)?цел[ьи]`),
  habit: starts(String.raw`(?:в\s+)?привычк[аиу]`),
  project: starts('проект'),
  link: starts('ярлык|ссылк[ауи]|сайт|закладк[ауи]'),
  task: starts(String.raw`(?:в\s+(?:план(?:\s+(?:дня|на\s+день))?|расписание|календарь|дела|задачи)|дел[оа]|задач[ауи]|напоминани[ея]|событие)`),
};

const quotedName = /^[«"']([^»"']+)[»"']/u;

/** «в папку Учёба: купить тетради». Имя берём из кавычек, до двоеточия или по известным папкам. */
function readNote(rest: string, { folders }: Context): Draft {
  const draft = (text: string, folder: string | null, folderId?: string): Draft => ({
    action: { kind: 'note', text: capital(strip(text, starts(String.raw`о\s+том,?\s+что|про\s+то,?\s+что|что`))), folder },
    open: folderId === undefined ? {} : { folderId },
  });
  const inside = /^[\s:,–—-]*(?:в|во)\s+папк[уе]\s+/iu.exec(rest);
  if (!inside) return draft(rest, null);
  const tail = rest.slice(inside[0].length);
  const quoted = quotedName.exec(tail);
  if (quoted) return draft(tail.slice(quoted[0].length), quoted[1] ?? null);
  const words = tail.split(' ');
  for (let count = Math.min(5, words.length); count > 0; count--) {
    const name = words.slice(0, count).join(' ').replace(/[:,–—-]+$/, '');
    const found = findFolders(folders, name);
    if (found.length > 0) return draft(words.slice(count).join(' '), name, found.length === 1 ? found[0]?.id : undefined);
  }
  const colon = /^([^:]{1,60}):/u.exec(tail);
  if (colon) return draft(tail.slice(colon[0].length), colon[1] ?? null);
  return draft(words.slice(1).join(' '), words[0] ?? null);
}

function readGoal(rest: string, { clock }: Context): Draft {
  const current = Number(clock.today.slice(0, 4));
  let year: number | null = null;
  const text = rest
    .replace(word(String.raw`(?:на|в)\s+(20\d\d)(?:\s*-?\s*(?:й|ом|м))?(?:\s+(?:год[уа]?|г))?`), (_, value: string) => {
      year = Number(value);
      return ' ';
    })
    .replace(word(String.raw`(?:на|в)\s+(эт|следующ)[а-я]+\s+год[у]?`), (_, which: string) => {
      year = current + (which.toLowerCase() === 'эт' ? 0 : 1);
      return ' ';
    })
    .replace(starts(String.raw`\s*на\s+год`), ' ');
  return { action: { kind: 'goal', title: cleanTitle(text), year, target: null, unit: '' }, open: {} };
}

const weekdayStart = String.raw`(?<![\p{L}\p{N}])(?:(?:в|во|по)\s+)?(?=(?:пн|вт|ср|чт|пт|сб|вс|понедельник|вторник|сред[уа]|четверг|пятниц|суббот|воскресень)(?:[а-я]*)(?![\p{L}\p{N}]))`;
const everyDay = [1, 2, 3, 4, 5, 6, 7];

function readHabit(rest: string, { clock }: Context): Draft | null {
  let timesPerDay = 1;
  const counts: Record<string, number> = { два: 2, три: 3, четыре: 4, пять: 5 };
  const text = rest.replace(word(String.raw`(\d{1,2}|два|три|четыре|пять)\s+раза?\s+в\s+день`), (_, count: string) => {
    timesPerDay = counts[count.toLowerCase()] ?? Number(count);
    return ' ';
  });
  if (timesPerDay < 1 || timesPerDay > 50) return null;
  // Дни привычки это всегда повтор: «в понедельник и среду» значит «каждый понедельник и среду».
  const repeated = text.replace(new RegExp(`${weekdayStart}`, 'iu'), 'каждый ');
  const isRepeat = (task: Draft | string | null) => task !== null && typeof task === 'object' && task.action.kind === 'task' && task.action.recurrence !== null;
  const plain = readTask(text, clock);
  const task = isRepeat(plain) || repeated === text ? plain : readTask(repeated, clock);
  if (task === null || typeof task === 'string' || task.action.kind !== 'task') return null;
  const { title, recurrence, startTime, date } = task.action;
  const weekdays =
    recurrence?.freq === 'weekly' && recurrence.interval === 1 ? recurrence.weekdays : recurrence?.freq === 'daily' && recurrence.interval === 1 ? everyDay : timesPerDay > 1 && !recurrence ? everyDay : null;
  // «Раз в месяц» или один день: такой привычки не бывает.
  if ((recurrence !== null && weekdays === null) || recurrence?.until || (recurrence === null && date !== null)) return null;
  const open: Open = startTime === null ? {} : { habitTime: { ...task.action, recurrence }, ...(task.open.bareHour ? { bareHour: true } : {}) };
  return { action: { kind: 'habit', title, weekdays, timesPerDay }, open };
}

function readOne(input: string, context: Context): Reading {
  const cleaned = strip(input, filler);
  const own = (draft: Draft | null): Reading => (draft ? { type: 'drafts', drafts: [draft], own: true } : unclear);

  const afterCommand = strip(cleaned, command);
  const isCommand = afterCommand !== cleaned;
  const isNew = starts('нов(?:ая|ую|ый|ое)').test(afterCommand);
  const rest = strip(afterCommand, adding);
  const url = siteOf(rest);
  const after = (marker: RegExp) => rest.replace(marker, '').trim();
  // После двоеточия идёт сам текст записи: в нём может быть и «удали», и вопрос.
  const isQuoted = Object.values(markers).some((marker) => marker.test(rest) && after(marker).startsWith(':'));
  if (!isQuoted) {
    if (isChange(cleaned)) return { type: 'say', text: onlyAdds };
    if (!markers.note.test(rest) && isQuestion(cleaned)) return { type: 'say', text: `На вопросы не отвечаю, только записываю. ${help}` };
  }
  const isLabel = (marker: RegExp) => marker.test(rest) && (isCommand || isNew || after(marker).startsWith(':'));

  if (!isQuoted && secondCommand.test(cleaned)) return unclear;
  if (markers.note.test(rest)) return own(readNote(after(markers.note).replace(/^[\s:,–—-]+/, ''), context));
  if (/^(?:в|во)\s+папк[уе]\s/iu.test(rest)) return own(readNote(rest, context));
  if (!isQuoted && [markers.goal, markers.habit, markers.project].some((marker) => marker.test(rest)) && isRemark(rest)) return unclear;
  if (markers.goal.test(rest)) return own(readGoal(after(markers.goal), context));
  if (markers.habit.test(rest)) return own(readHabit(after(markers.habit), context));
  if (isLabel(markers.project)) return own({ action: { kind: 'project', title: capital(after(markers.project).replace(/^[\s:,–—-]+/, '').replace(/[«»"]/g, '')) }, open: {} });
  if (isLabel(markers.link) || (markers.link.test(rest) && url)) {
    const title = strip(after(markers.link).replace(urlPattern, ' '), starts('на|для|с\\s+названием|сайт')).replace(/\s+/g, ' ').replace(/[\s:,–—-]+$/, '').trim();
    return own({ action: { kind: 'link', title: capital(title), url }, open: {} });
  }

  const isTask = markers.task.test(rest);
  const body = isTask ? after(markers.task) : rest;
  if (!body.trim()) return { type: 'say', text: `Что записать? ${help}` };
  if (isUnsure(body)) return unclear;

  const isReminder = reminder.test(rest);
  const task = readTask(body, context.clock);
  if (typeof task === 'string') return { type: 'say', text: `${task}. Поправь фразу и отправь ещё раз.`, again: true };
  if (task === null) return unclear;
  // «завтра вечером» без дела: «вечером» это не название.
  if (task.action.kind === 'task' && task.action.title && isTimeOnly(task.action.title)) {
    const part = dayPart.exec(task.action.title)?.[0].toLowerCase();
    if (!part || part !== task.action.title.toLowerCase()) return unclear;
    task.action.title = '';
    task.open.part = part;
    task.open.time = true;
  }
  const deed = task.action.kind === 'task' ? task.action.title : '';
  if (hasSecondDeed(deed) && !infinitive.test(deed)) return unclear;
  const length = body.split(/\s+/).length;
  // Рассуждение, а не запись: название из него вышло бы нелепым.
  if (length > 12 || chatty.test(body)) return unclear;
  // «поставь встречу завтра» → «Встреча».
  if (isCommand && task.action.kind === 'task') {
    task.action.title = task.action.title.replace(/^(встреч|тренировк|защит)у(?![\p{L}])/iu, '$1а').replace(/^(консультаци)ю(?![\p{L}])/iu, '$1я');
  }
  if (isDated(task)) return own(task);
  const title = task.action.kind === 'task' ? task.action.title : '';
  if (isTask || isReminder || infinitive.test(title) || (eventNoun.test(title) && length <= 8)) return { type: 'drafts', drafts: [task], own: isTask || isReminder };
  // Ни раздела, ни времени: коротким словам хватит вопроса, длинное пусть разберёт Claude.
  if (length > 5 || task.open.maybeTime) return unclear;
  return { type: 'drafts', drafts: [{ action: task.action, open: { ...task.open, section: { withLink: url } } }], own: false };
}

const dayAhead = String.raw`(?=(?:в|во|сегодня|завтра|послезавтра|потом|вечером|утром)\s)`;
const separator = new RegExp(String.raw`\s*(?:\n+|;|(?<=\p{L}{3})\.\s+(?=\p{Lu})|,?\s+(?:а\s+(?:также|ещ[её]|потом)|и\s+(?:ещ[её]|также))\s+|,\s*а\s+${dayAhead})\s*`, 'iu');

/** Фраза целиком. Несколько записей: только когда каждая часть понята сама. */
export function readPhrase(input: string, context: Context): Reading {
  const text = input.replace(/[ \t]+/g, ' ').trim();
  if (hello.test(text)) return { type: 'say', text: help };
  const isNote = markers.note.test(strip(text, filler, command, adding));
  const parts = isNote ? [text] : text.split(separator).filter((part) => /[\p{L}\p{N}]/u.test(part));
  if (parts.length <= 1) return readOne(parts[0] ?? '', context);
  const readings = parts.map((part) => readOne(part, context));
  const drafts = readings.flatMap((reading) => (reading.type === 'drafts' ? reading.drafts : []));
  // «Завтра. Встреча в 9 утра» это одна запись, разбитая точкой.
  if (drafts.some(({ action }) => action.kind === 'task' && !action.title)) return readOne(text, context);
  if (readings.some(({ type }) => type !== 'drafts') || drafts.length > maxActions) return unclear;
  return { type: 'drafts', drafts, own: true };
}

