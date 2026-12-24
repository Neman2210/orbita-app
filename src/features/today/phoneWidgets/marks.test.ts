import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { repos, store, taskOccurrenceId, type InputOf, type Task } from '@/data';
import { linkAccount } from '@/sync/state';
import { toIsoDate } from '@/lib/date';
import cases from '../../../../ios/App/Rules/Tests/RulesTests/widgets.json';
import { isCarried, taskItem, taskItems } from '../../planner/items';
import { parseMark, settleMarks } from './marks';
import { readContent } from './snapshot';

const id = '00000000-0000-4000-8000-000000000001';
const day = '2026-12-24';
/** 24 декабря 2026, 10:00 в Алматы: приложение открыли после нажатий из общих примеров. */
const opened = Date.parse('2026-12-24T10:00:00+05:00');
const nine = Date.parse('2026-12-24T09:00:00+05:00');
const minute = 60_000;
const press = (done: boolean, at: number, on = day, task = id) => `${task}/${on}/${done ? 1 : 0}/${at}`;
const report = vi.fn();
const settle = (...texts: string[]) => settleMarks(texts, true, report);
const seed = (fields: Partial<InputOf<'tasks'>> = {}, at = nine) => repos.tasks.upsert(id, { title: 'Дело', date: day, ...fields }, at);
const task = async () => (await repos.tasks.get(id)) as Task;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: opened });
  report.mockReset();
  await store.db.tasks.clear();
  await store.db.taskOccurrences.clear();
  await store.db.outbox.clear();
});
afterEach(() => vi.useRealTimers());

it('строка читается целиком или никак, как в Swift', () => {
  for (const { text, ...mark } of cases.marks.valid) expect(parseMark(text), text).toEqual(mark);
  for (const text of cases.marks.broken) expect(parseMark(text), text).toBeNull();
});

it('после применения снимок ровно такой, каким его уже показывал виджет', async () => {
  for (const { id: known, ...fields } of cases.input.tasks) await repos.tasks.upsert(known, fields as InputOf<'tasks'>, 1);
  for (const mark of cases.input.marks) await repos.taskOccurrences.upsert(taskOccurrenceId(mark.taskId, mark.date), mark as InputOf<'taskOccurrences'>, 1);
  expect(await settle(...cases.marks.list)).toHaveLength(cases.marks.list.length);
  const sorted = (list: readonly { id: string; day: string }[]) => [...list].sort((a, b) => `${a.id}${a.day}`.localeCompare(`${b.id}${b.day}`));
  const { tasks } = await readContent(new Date());
  expect(sorted(JSON.parse(JSON.stringify(tasks)) as typeof tasks)).toEqual(sorted(cases.marks.tasks));

  // И «План дня» в приложении показывает то же самое, в том числе после полуночи.
  const [records, marks] = [await repos.tasks.list(), await repos.taskOccurrences.list()];
  for (const { at, left, rows } of cases.marks.plan) {
    const today = at.slice(0, 10);
    const own = taskItems(records, marks, [today]);
    const carried = records.filter((record) => isCarried(record, today)).map((record) => taskItem(record, record.date ?? ''));
    expect([...own, ...carried].map(({ title }) => title).sort(), at).toEqual(rows.map((row) => row.split(' | ')[1]).sort());
    expect(own.filter(({ done }) => !done), at).toHaveLength(left);
  }
});

it('отметка ложится в базу и в очередь со временем нажатия, второй раз ничего не меняет', async () => {
  await seed({ top3Slot: 2 });
  await store.db.outbox.clear();
  const text = press(true, nine + minute);
  expect(await settle(text)).toEqual([text]);
  const saved = await task();
  expect(saved).toMatchObject({ done: true, doneAt: nine + minute, updatedAt: nine + minute, top3Slot: 2, title: 'Дело' });
  expect(await store.db.outbox.toArray()).toMatchObject([{ recordId: id, updatedAt: nine + minute }]);
  // Приложение закрыли до того, как строка убрана: при следующем запуске она придёт снова.
  expect(await settle(text)).toEqual([text]);
  expect(await task()).toEqual(saved);
});

it('решает последнее нажатие, порядок строк не важен', async () => {
  await seed();
  const presses = [press(true, nine + 3), press(false, nine + 2), press(true, nine + 1)];
  expect(await settle(...presses)).toHaveLength(3);
  expect((await task()).done).toBe(true);
  await settle(press(false, nine + 9), press(true, nine + 8));
  expect(await task()).toMatchObject({ done: false, doneAt: null });
  // Отметил и снял: дело не тронуто, и чужую правку такая запись не перебьёт.
  const before = await task();
  await settle(press(true, nine + 20), press(false, nine + 21));
  expect(await task()).toEqual(before);
});

it('правка новее нажатия побеждает, на этом устройстве и на ПК', async () => {
  await seed({}, nine + 5 * minute);
  await settle(press(true, nine));
  expect((await task()).done).toBe(false);
  // На ПК отметили и сняли позже нажатия, а сюда это придёт после: сервер сравнит время нажатия, а не открытия.
  await settle(press(true, nine + 6 * minute));
  expect((await task()).done).toBe(true);
  await repos.tasks.applyRemote([{ ...(await task()), done: false, doneAt: null, updatedAt: nine + 7 * minute, deviceId: 'pc' }]);
  expect((await task()).done).toBe(false);
});

it('удалённое не оживает, перенесённое до нажатия отмечается на новом дне', async () => {
  await seed();
  await repos.tasks.update(id, { date: '2026-12-26' }, nine + 1);
  await settle(press(true, nine + minute));
  expect(await task()).toMatchObject({ date: '2026-12-26', done: true });
  // Перенесли после нажатия: новее перенос.
  await repos.tasks.update(id, { date: '2026-12-27', done: false }, nine + 3 * minute);
  await settle(press(true, nine + 2 * minute));
  expect((await task()).done).toBe(false);
  await repos.tasks.softDelete(id, nine + 4 * minute);
  const text = press(true, nine + 5 * minute);
  expect(await settle(text)).toEqual([text]);
  expect(await task()).toMatchObject({ done: false, deletedAt: nine + 4 * minute });
});

it('повтор: отмечается только свой день, снятая позже отметка не возвращается', async () => {
  await seed({ date: '2026-12-21', recurrence: { freq: 'daily', interval: 1, weekdays: [], until: null } });
  const shown = async () => (await repos.taskOccurrences.list()).map(({ date, status }) => `${date} ${status}`);
  await settle(press(true, nine + minute));
  expect(await shown()).toEqual([`${day} done`]);
  expect((await task()).done).toBe(false);
  await settle(press(false, nine + 5 * minute));
  expect(await shown()).toEqual([]);
  // Сняли в 09:05, нажатие от 09:03 дошло позже.
  await settle(press(true, nine + 3 * minute));
  expect(await shown()).toEqual([]);
  await repos.taskOccurrences.upsert(taskOccurrenceId(id, day), { taskId: id, date: day, status: 'skipped' }, nine + 6 * minute);
  await settle(press(true, nine + 7 * minute));
  expect(await shown()).toEqual([`${day} skipped`]);
});

it('часы перевели назад: отметка из будущего применяется один раз и не возвращается', async () => {
  await seed();
  const text = press(true, opened + minute);
  await settle(text);
  expect(await task()).toMatchObject({ done: true, updatedAt: opened + minute });
  // Сняли в приложении, а строка осталась после обрыва и пришла снова, в том числе когда её время настало.
  await repos.tasks.update(id, { done: false, doneAt: null });
  const cleared = await task();
  await settle(text);
  vi.setSystemTime(opened + 10 * minute);
  await settle(text);
  expect(await task()).toEqual(cleared);
  // Дальше суток это уже не часы.
  const far = press(true, opened + 48 * 60 * minute);
  expect(await settle(far)).toEqual([far]);
  expect(await task()).toEqual(cleared);
});

it('пока правок с других устройств ждём, уходит только то, что уже ничего не изменит', async () => {
  await seed({}, nine + 2 * minute);
  const [lost, waits, unknown] = [press(true, nine), press(true, nine + 5 * minute), press(true, nine, day, '00000000-0000-4000-8000-0000000000ff')];
  expect(await settleMarks([lost, unknown, 'мусор'], false, report)).toEqual(['мусор', lost]);
  expect(await settleMarks([lost, waits], false, report)).toEqual([]);
  expect((await task()).done).toBe(false);
});

it('другая учётная запись: чужих отметок не остаётся ни в базе, ни в очереди', async () => {
  await seed();
  await linkAccount(store, { id: 'b', email: 'b@example.com' }, 'replace');
  const text = press(true, nine + minute);
  expect(await settle(text)).toEqual([text]);
  expect(await store.db.tasks.count()).toBe(0);
  expect(await store.db.taskOccurrences.count()).toBe(0);
  expect(await store.db.outbox.count()).toBe(0);
});

it('восстановленное из копии позже нажатия остаётся как в копии', async () => {
  await seed();
  await repos.tasks.softDelete(id, nine + 1);
  await repos.tasks.upsert(id, { title: 'Из копии', date: day }, nine + 2 * minute);
  await settle(press(true, nine + minute));
  expect(await task()).toMatchObject({ title: 'Из копии', done: false });
});

it('не вышло записать: остаются все строки этого дела, остальные применяются', async () => {
  await seed();
  const other = '00000000-0000-4000-8000-000000000002';
  await repos.tasks.upsert(other, { title: 'Другое', date: day }, nine);
  const update = vi.spyOn(repos.tasks, 'update').mockRejectedValueOnce(new Error('база занята'));
  const [stuck, older, fine] = [press(true, nine + 2), press(false, nine + 1), press(true, nine + 3, day, other)];
  expect(await settle(stuck, older, fine, 'мусор')).toEqual(['мусор', fine]);
  expect(report).toHaveBeenCalledOnce();
  update.mockRestore();
  expect(await settle(stuck, older)).toEqual([stuck, older]);
  expect((await task()).done).toBe(true);
});

it('отметка меняет только «сделано»', async () => {
  const before = await seed({ title: 'Дело', note: 'описание', startTime: '10:00', endTime: '11:00', color: 'red', order: 5 });
  await settle(press(true, nine + minute));
  expect(await task()).toEqual({ ...before, done: true, doneAt: nine + minute, updatedAt: nine + minute });
  expect(toIsoDate(new Date(nine))).toBe(day);
});
