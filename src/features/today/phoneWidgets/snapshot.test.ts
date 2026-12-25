import { expect, it } from 'vitest';
import { externalEventSchema, repos, taskOccurrenceId, externalEvents, campusCache, type ExternalEvent, type Task, type TaskOccurrence } from '@/data';
import { nextLesson } from '@/features/campus/engine';
import { campusNow, toIsoDate } from '@/lib/date';
import type { NoteCards } from '@/features/notes';
import { sectionOf, widgetSections } from '@/platform/ios/links';
import cases from '../../../../ios/App/Rules/Tests/RulesTests/widgets.json';
import { dayTitle } from '../../planner/dates';
import { eventItem, lessonMarkId, timeText } from '../../planner/items';
import { buildContent, fitContent, maxBytes, readContent, type Snapshot, type SnapshotContent } from './snapshot';

/**
 * Примеры в widgets.json общие со Swift (`swift test` в ios/App/Rules). Здесь проверяется, что снимок из них
 * собирается ровно такой, какой читает Swift, и что ответы виджета совпадают с ответами самого приложения.
 */
const now = new Date(cases.input.now);
const base = { createdAt: 0, updatedAt: 0, deletedAt: null, deviceId: 'a' };
const blankTask = {
  ...base, note: '', date: null, startTime: null, endTime: null, done: false, doneAt: null, top3Slot: null,
  recurrence: null, seriesId: null, goalId: null, color: null, sourceRef: null, order: 0,
};
const tasks = cases.input.tasks.map((task) => ({ ...blankTask, ...task }) as Task);
const marks = cases.input.marks.map((mark, index) => ({ ...base, id: String(index), ...mark }) as TaskOccurrence);
const events: ExternalEvent[] = cases.input.events
  .map((event) =>
    // Запись событий не в тот же миг, что приход данных: время в снимке берётся из кампуса.
    externalEventSchema.parse({ ...event, id: `${event.source}:${event.externalId}`, updatedAt: now.getTime() - 3_600_000 }),
  )
  .sort((a, b) => a.date.localeCompare(b.date) || (a.startTime ?? '').localeCompare(b.startTime ?? ''));

const build = (change: Partial<Parameters<typeof buildContent>[0]> = {}) =>
  buildContent({ now, tasks, marks, events, campus: cases.input.campus, ...change });
const plain = (value: unknown) => JSON.parse(JSON.stringify(value)) as unknown;
/** Часы Алматы: в примерах телефон дома. */
const clock = (at: Date) => at.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Almaty' });

function buildState({ campus, events: own, tasks: errands }: (typeof cases.states)[number]) {
  return build({
    campus,
    events: own.map((event) => externalEventSchema.parse({ ...event, id: `${event.source}:${event.externalId}`, updatedAt: 1 })),
    tasks: errands.map((task) => ({ ...blankTask, ...task })),
    marks: [],
  });
}

it('снимок из общих примеров ровно такой, какой читает Swift', () => {
  const snapshot: Snapshot = { ...build(), createdAt: now.getTime() };
  expect(plain(snapshot)).toEqual(cases.snapshot);
});

it('в снимке нет описаний, преподавателей и ссылок, id есть только у дел', () => {
  const text = JSON.stringify(build());
  expect(text).not.toMatch(/Этого текста|Лунина|example\.com|campus:a|Скрытый/);
  expect(JSON.stringify(build().events)).not.toMatch(/00000000|"id"/);
});

it('отмеченное занятие в снимке сделано, даже через месяц и после полуночи', async () => {
  const at = new Date('2026-12-23T04:20:00Z');
  const lesson = (externalId: string, date: string, kind: 'lecture' | 'exam', startTime: string, endTime: string) => ({ externalId, title: externalId, date, kind, startTime, endTime });
  await externalEvents.replaceRange('campus', { from: '2026-12-01', to: '2027-02-01', kinds: ['lecture', 'exam'] }, [
    lesson('пара', '2026-12-23', 'lecture', '10:00', '11:00'), lesson('другая', '2026-12-23', 'lecture', '12:00', '13:00'),
    lesson('ночная', '2026-12-22', 'lecture', '23:00', '01:00'), lesson('экзамен', '2027-01-15', 'exam', '10:00', '12:00'),
  ]);
  for (const [id, date] of [['пара', '2026-12-23'], ['ночная', '2026-12-22'], ['экзамен', '2027-01-15']] as const) {
    const taskId = lessonMarkId({ id: `campus:${id}` });
    await repos.taskOccurrences.upsert(taskOccurrenceId(taskId, date), { taskId, date, status: 'done' });
  }
  const done = (await readContent(at)).events.map((event) => [event.title, event.done ?? false]);
  expect(Object.fromEntries(done)).toEqual({ пара: true, другая: false, ночная: true, экзамен: true });
  await externalEvents.clear('campus');
  for (const { id } of await repos.taskOccurrences.list()) await repos.taskOccurrences.softDelete(id);
});

it('следующая пара та же, что в разделе «Кампус»', () => {
  const lessons = events.filter(({ source, kind }) => source === 'campus' && kind !== 'deadline');
  for (const { at, title, phase, until } of cases.next) {
    if (!title || at > '2026-12-31') continue;
    const found = nextLesson(lessons, new Date(at));
    expect(found?.lesson.title, at).toBe(title);
    expect(found?.state, at).toBe(phase === 'now' ? 'now' : 'next');
    if (until) expect(found?.minutes, at).toBe((Date.parse(until) - Date.parse(at)) / 60_000);
  }
});

it('время и сроки теми же словами, что в «Плане дня»', () => {
  const words = new Map(events.map((event) => [event.title, timeText(eventItem(event))]));
  const rows = cases.plan.flatMap((check) => check.rows ?? []).map((row) => row.split(' | '));
  const known = rows.filter(([, title = '']) => words.has(title));
  expect(known.length).toBeGreaterThan(0);
  for (const [time, title = ''] of known) expect(time, title).toBe(words.get(title));
});

it('дни теми же словами, что в приложении', () => {
  for (const { day, today, title } of cases.days) expect(dayTitle(day, today), day).toBe(title);
});

it('ссылки виджетов: разделы из списка, остальное не проходит', () => {
  expect(cases.links.sections.map(sectionOf)).toEqual([...widgetSections]);
  for (const url of [...cases.links.launch, ...cases.links.foreign]) expect(sectionOf(url), url).toBeNull();
  const { note, notNoteIds } = cases.links;
  expect(sectionOf(note.url)).toBe(`/notes/${note.id}`);
  for (const id of notNoteIds.filter((id) => id !== 'new')) expect(sectionOf(`orbita://open/notes/${id}`), id).toBeNull();
});

it('в поездке снимок накрывает и день телефона, и день Алматы', () => {
  const content = build();
  expect(content.from <= toIsoDate(now) && content.from <= campusNow(now).date).toBe(true);
  expect(content.to).toBe('2026-12-30');
});

it('сделанное сегодня дело прошлого дня в снимке до полуночи, как в «Плане дня»', () => {
  const old = (id: string, date: string, doneAt: string | null, fields: Partial<Task> = {}) =>
    ({ ...blankTask, id, title: id, date, done: doneAt !== null, doneAt: doneAt && Date.parse(doneAt), ...fields }) as Task;
  const list = [
    old('сделано сегодня', '2026-12-20', '2026-12-24T07:00:00+05:00'),
    old('сделано вчера', '2026-12-20', '2026-12-23T07:00:00+05:00'),
    old('ждёт', '2026-12-19', null),
    old('повтор', '2026-12-20', '2026-12-24T07:00:00+05:00', { seriesId: 'x' }),
  ];
  expect(plain(build({ tasks: list, marks: [] }).tasks)).toEqual([
    { id: 'ждёт', day: '2026-12-19', title: 'ждёт', carries: true },
    { id: 'сделано сегодня', day: '2026-12-20', title: 'сделано сегодня', done: true, carries: true, doneOn: '2026-12-24' },
  ]);
});

it('слишком большой: уходят дальние сроки, потом дальние дни, и конец снимка сдвигается', () => {
  const many = Array.from({ length: 7 * 60 }, (_, index) => ({
    ...blankTask,
    id: String(index),
    title: `Дело ${index} ${'очень длинное название '.repeat(9)}`,
    date: `2026-12-${24 + (index % 7)}`,
  })) as Task[];
  const full = build({ tasks: many });
  expect(full.tasks.filter(({ day }) => day === '2026-12-24')).toHaveLength(40);
  expect(full.tasks.every(({ title }) => title.length <= 90)).toBe(true);
  const size = (content: SnapshotContent) => new TextEncoder().encode(JSON.stringify(content)).length;
  expect(size(full)).toBeGreaterThan(maxBytes);
  const small = fitContent(full);
  expect(size(small)).toBeLessThanOrEqual(maxBytes);
  expect(small.to < full.to && small.to >= small.from).toBe(true);
  expect([...small.tasks, ...small.events].every(({ day }) => day <= small.to)).toBe(true);
  // Чуть-чуть не влезает: достаточно убрать сроки за пределами недели.
  const trimmed = fitContent(build(), size(build()) - 1);
  expect(trimmed.to).toBe('2026-12-30');
  expect(trimmed.events.some(({ day }) => day > trimmed.to)).toBe(false);
});

it('заметки в снимке: только название и начало текста, всё остальное как без них', () => {
  const { total, cards, snapshot } = cases.notes;
  const content = build({ notes: { total, cards: cards as NoteCards['cards'] } });
  expect(plain(content)).toEqual({ ...(plain(build()) as object), notes: snapshot, noteCount: total });
  // Виджета с заметками нет: ни текста, ни числа.
  expect(plain(build())).not.toHaveProperty('notes');
  expect(plain(build())).not.toHaveProperty('noteCount');
});

it('не влезает: заметки уходят первыми и с конца, пары и дела остаются', () => {
  const long = Array.from({ length: 6 }, (_, index) => ({ id: `id${index}`, title: 'Щ'.repeat(300), text: 'Щ'.repeat(300), pinned: false, color: null }));
  const full = build({ notes: { total: 40, cards: long } });
  expect(full.notes?.map(({ title, text }) => [title.length, text?.length])).toEqual(Array(6).fill([90, 140]));
  const bare = build();
  const size = (content: SnapshotContent) => new TextEncoder().encode(JSON.stringify(content)).length;
  // Шесть самых длинных заметок занимают меньше десятой части предела.
  expect(size(full) - size(bare)).toBeLessThan(maxBytes / 10);
  const some = fitContent(full, size(full) - 1);
  expect(some.notes?.map(({ id }) => id)).toEqual(['id0', 'id1', 'id2', 'id3', 'id4']);
  expect({ ...some, notes: undefined }).toEqual({ ...full, notes: undefined });
  const none = fitContent(full, size(bare) + 40);
  expect(none).toMatchObject({ notes: [], noteCount: 40, to: bare.to });
  expect([none.events, none.tasks]).toEqual([bare.events, bare.tasks]);
});

it('самый занятый день помещается целиком', () => {
  const busy = Array.from({ length: 100 }, (_, index) => ({ ...blankTask, id: String(index), title: 'Щ'.repeat(200), date: '2026-12-24' })) as Task[];
  const crowd = Array.from({ length: 100 }, (_, index) => ({ ...events[2], id: `campus:${index}`, title: 'Щ'.repeat(200), room: 'Щ'.repeat(200) })) as ExternalEvent[];
  const small = fitContent(build({ tasks: busy, events: crowd }));
  expect(new TextEncoder().encode(JSON.stringify(small)).length).toBeLessThanOrEqual(maxBytes);
  expect(small.to >= '2026-12-24').toBe(true);
  expect(small.tasks).toHaveLength(40);
});

it('пусто, данные старые и не загружались различимы и без событий впереди', () => {
  for (const state of cases.states) expect(plain({ ...buildState(state), createdAt: now.getTime() }), state.name).toEqual(state.snapshot);
});

it('подпись «Плана дня» в примерах говорит о самых старых данных кампуса, а не о времени записи', () => {
  for (const state of cases.states) {
    const { expired, lessonsAt, deadlinesAt } = buildState(state);
    const missing = lessonsAt === undefined ? (deadlinesAt === undefined ? 'кампус не загружен' : 'нет расписания') : 'нет сроков';
    if (lessonsAt === undefined || deadlinesAt === undefined) {
      expect(state.planUpdated, state.name).toBe(expired ? 'нужен вход' : missing);
      continue;
    }
    const at = new Date(Math.min(lessonsAt, deadlinesAt));
    const day = toIsoDate(at) === toIsoDate(now) ? clock(at) : dayTitle(toIsoDate(at), toIsoDate(now)).replace(/^.*, /, '');
    expect(state.planUpdated, state.name).toBe(`${expired ? 'нужен вход ·' : 'обновлено'} ${day}`);
  }
});

it('время данных и истёкшая сессия берутся из кампуса, а не из видимых событий', async () => {
  const status = { problem: 'expired', checkedAt: 2, loadedAt: 1, parts: {} };
  await campusCache.put('status', status);
  await campusCache.put('schedule@1', {}, 111);
  await campusCache.put('assignments@1', {}, 222);
  expect(await readContent()).toMatchObject({ campus: true, expired: true, lessonsAt: 111, deadlinesAt: 222, events: [] });
  // Ответ не дошёл до событий: за свежий он не сходит.
  const notShared = { result: 'not-shared', kept: false, skipped: 0, problems: [], isStoredPartial: false };
  await campusCache.put('status', { ...status, problem: null, parts: { schedule: notShared } });
  const content = await readContent();
  expect(content).toMatchObject({ campus: true, deadlinesAt: 222 });
  expect(plain(content)).not.toHaveProperty('lessonsAt');
  expect(plain(content)).not.toHaveProperty('expired');
  await campusCache.clear();
});

it('вошёл, но ещё ничего не загружалось: времени в снимке нет', async () => {
  await campusCache.put('status', { problem: null, checkedAt: null, loadedAt: null, parts: {} });
  const content = plain(await readContent());
  expect(content).toMatchObject({ campus: true });
  expect(content).not.toHaveProperty('lessonsAt');
  expect(content).not.toHaveProperty('deadlinesAt');
  await campusCache.clear();
});

it('заметки из базы: закреплённые первыми, без корзины и удалённых, читаются только для своего виджета', async () => {
  const add = (fields: Parameters<typeof repos.notes.create>[0]) => repos.notes.create(fields);
  const pinned = await add({ title: 'Главная', plainText: 'первая строка\n\nвторая', pinned: true });
  const plainNote = await add({ plainText: 'Без названия\nдальше' });
  const trashed = await add({ title: 'В корзине', trashedAt: 1 });
  const deleted = await add({ title: 'Удалена' });
  await repos.notes.softDelete(deleted.id);
  expect(plain(await readContent())).not.toHaveProperty('notes');
  expect(plain(await readContent(new Date(), true))).toMatchObject({
    noteCount: 2,
    notes: [
      { id: pinned.id, title: 'Главная', text: 'первая строка вторая', pinned: true },
      { id: plainNote.id, title: 'Без названия', text: 'дальше' },
    ],
  });
  for (const { id } of [pinned, plainNote, trashed]) await repos.notes.softDelete(id);
  expect(await readContent(new Date(), true)).toMatchObject({ noteCount: 0, notes: [] });
});

it('«Приём закрыт» с будущим сроком ждёт, как в «Плане дня»', () => {
  const closed = externalEventSchema.parse({
    id: 'campus:closed', externalId: 'closed', source: 'campus', kind: 'deadline', title: 'Отчёт',
    date: '2026-12-26', startTime: '18:00', status: 'CLOSED', updatedAt: 1,
  });
  expect(eventItem(closed).done).toBe(false);
  expect(plain(build({ events: [closed] }).events[0])).not.toHaveProperty('done');
});

it('читает базу: пустая, с делом, после выхода из кампуса', async () => {
  expect(await readContent()).toMatchObject({ campus: false, events: [], tasks: [] });
  const today = toIsoDate(new Date());
  await repos.tasks.create({ title: 'Дело', date: today, note: 'секрет' });
  await campusCache.put('status', {});
  await externalEvents.replaceRange('campus', { from: today, to: '2100-01-01', kinds: ['lecture'] }, [
    { externalId: 'x', kind: 'lecture', title: 'Пара', date: today, startTime: '09:00' },
  ]);
  const content = await readContent();
  expect(content).toMatchObject({ campus: true, tasks: [{ title: 'Дело', carries: true }], events: [{ title: 'Пара' }] });
  expect(JSON.stringify(content)).not.toContain('секрет');
  await campusCache.clear();
  await externalEvents.clear('campus');
  expect(await readContent()).toMatchObject({ campus: false, events: [] });
});
