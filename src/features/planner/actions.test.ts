import { beforeEach, describe, expect, it } from 'vitest';
import { repos } from '@/data';
import { addDays } from '@/lib/date';
import { createTask, deleteTask, emptyDraft, moveTask, nudged, nudgeTask, saveTask, draftOf, setDone, setTop3, top3Of, type TaskDraft } from './actions';
import { taskItems, type TaskItem } from './items';

const monday = '2026-12-21';
const days = Array.from({ length: 21 }, (_, index) => addDays(monday, index));

async function load(): Promise<TaskItem[]> {
  return taskItems(await repos.tasks.list(), await repos.taskOccurrences.list(), days).sort((a, b) => a.date.localeCompare(b.date) || (a.start ?? 0) - (b.start ?? 0));
}
/** «23 07:00», у сделанного «+». */
const shown = async () => (await load()).map(({ date, task, done }) => `${date.slice(5)} ${task.startTime ?? '-'}${done ? '+' : ''}`);
const on = async (date: string): Promise<TaskItem> => {
  const item = (await load()).find((candidate) => candidate.date === date);
  if (!item) throw new Error(`Нет дела на ${date}`);
  return item;
};
const add = (fields: Partial<TaskDraft>) => createTask({ ...emptyDraft, title: 'Зал', ...fields });
const gym = { date: monday, startTime: '07:00', endTime: '08:00', recurrence: { freq: 'weekly', interval: 1, weekdays: [1, 3, 5], until: '2027-01-05' } } as const;
const addGym = () => add({ ...gym, recurrence: { ...gym.recurrence, weekdays: [1, 3, 5] } });

beforeEach(async () => {
  for (const { id } of await repos.tasks.list()) await repos.tasks.softDelete(id);
  for (const { id } of await repos.taskOccurrences.list()) await repos.taskOccurrences.softDelete(id);
});

describe('повторы', () => {
  it('первый повтор встаёт на подходящий день недели', async () => {
    const { date } = await add({ ...gym, date: '2026-12-22', recurrence: { ...gym.recurrence, weekdays: [5] } });
    expect(date).toBe('2026-12-25');
  });

  it('перенос одного: пропуск в серии и отдельное дело со ссылкой на неё', async () => {
    const { id } = await addGym();
    await setDone(await on('2026-12-21'), true);
    const key = await moveTask(await on('2026-12-23'), { date: '2026-12-24', startTime: '09:00', endTime: '10:30' }, 'one');
    expect(await shown()).toEqual(['12-21 07:00+', '12-24 09:00', '12-25 07:00', '12-28 07:00', '12-30 07:00', '01-01 07:00', '01-04 07:00']);
    const moved = await on('2026-12-24');
    expect(moved.key).toBe(key);
    expect(moved.task).toMatchObject({ seriesId: id, recurrence: null, endTime: '10:30' });
    expect((await repos.taskOccurrences.list()).map(({ date, status }) => [date, status]).sort()).toEqual([['2026-12-21', 'done'], ['2026-12-23', 'skipped']]);
  });

  it('перенос следующих: прошлое с отметками на месте, двигается только этот день недели', async () => {
    await addGym();
    await setDone(await on('2026-12-21'), true);
    await deleteTask(await on('2026-12-30'));
    await setDone(await on('2026-12-28'), true);
    await moveTask(await on('2026-12-23'), { date: '2026-12-24', startTime: '09:00', endTime: '10:00' }, 'following');
    // Пропуск 30-го переехал на 31-е вместе с повтором, отметка понедельника осталась.
    expect(await shown()).toEqual(['12-21 07:00+', '12-24 09:00', '12-25 09:00', '12-28 09:00+', '01-01 09:00', '01-04 09:00']);
  });

  it('перенос назад не оставляет двойников', async () => {
    await addGym();
    await moveTask(await on('2026-12-25'), { date: '2026-12-22', startTime: '07:00', endTime: '08:00' }, 'following');
    expect(await shown()).toEqual(['12-21 07:00', '12-22 07:00', '12-23 07:00', '12-28 07:00', '12-29 07:00', '12-30 07:00', '01-04 07:00', '01-05 07:00']);
  });

  it('правка с первого повтора меняет ту же серию, а не создаёт новую', async () => {
    const { id } = await addGym();
    await moveTask(await on(monday), { date: monday, startTime: '10:00', endTime: '11:00' }, 'following');
    const tasks = await repos.tasks.list();
    expect(tasks.map((task) => [task.id, task.startTime])).toEqual([[id, '10:00']]);
  });

  it('серию можно закончить разовым делом', async () => {
    await addGym();
    const item = await on('2026-12-25');
    await saveTask(item, { ...draftOf(item), recurrence: null }, 'following');
    expect(await shown()).toEqual(['12-21 07:00', '12-23 07:00', '12-25 07:00']);
  });

  it('удаление одного, следующих и всей серии отменяется', async () => {
    await addGym();
    const before = await shown();
    const undoOne = await deleteTask(await on('2026-12-23'));
    expect(await shown()).toEqual(before.filter((line) => !line.startsWith('12-23')));
    await undoOne();
    const undoFollowing = await deleteTask(await on('2026-12-25'), 'following');
    expect(await shown()).toEqual(before.slice(0, 2));
    await undoFollowing();
    const undoAll = await deleteTask(await on(monday), 'following');
    expect(await shown()).toEqual([]);
    await undoAll();
    expect(await shown()).toEqual(before);
  });
});

describe('перенос', () => {
  it('стрелки не выводят дело за край дня', () => {
    const place = { date: monday, startTime: '23:00', endTime: '24:00' };
    expect(nudged(place, { minutes: 15 })).toEqual(place);
    expect(nudged({ ...place, startTime: '00:10', endTime: '01:00' }, { minutes: -15 })).toEqual({ date: monday, startTime: '00:00', endTime: '00:50' });
    expect(nudged({ ...place, startTime: '10:00', endTime: '10:15' }, { length: -15 })).toMatchObject({ endTime: '10:15' });
    expect(nudged({ ...place, startTime: '10:00', endTime: null }, { length: 15 })).toMatchObject({ endTime: '10:45' });
    expect(nudged({ ...place, date: '2026-12-31' }, { days: 1 })).toMatchObject({ date: '2027-01-01', startTime: '23:00' });
  });

  it('частые нажатия складываются', async () => {
    const { id } = await add({ date: monday, startTime: '10:00', endTime: '11:00' });
    await Promise.all([1, 2, 3, 4].map(() => nudgeTask(id, { minutes: 15 })));
    expect(await repos.tasks.get(id)).toMatchObject({ startTime: '11:00', endTime: '12:00' });
  });
});

describe('топ-3', () => {
  const titles = async () => Object.values(top3Of(await load())).map((item) => item?.title ?? null);

  it('новое дело занимает место, прежнее остаётся в плане, перенос на другой день освобождает место', async () => {
    await add({ title: 'Первое', date: monday });
    await setTop3(await on(monday), monday, 1);
    await add({ title: 'Второе', date: '2026-12-22' });
    await setTop3(await on('2026-12-22'), monday, 1);
    expect(await titles()).toEqual(['Второе', null, null]);
    expect(await load()).toHaveLength(2);
    const second = (await load()).find(({ title }) => title === 'Второе');
    if (second) await moveTask(second, { date: '2026-12-22', startTime: null, endTime: null });
    expect(await titles()).toEqual([null, null, null]);
  });

  it('повтор попадает в топ-3 только на свой день', async () => {
    await addGym();
    await setTop3(await on('2026-12-23'), '2026-12-23', 2);
    expect((await load()).filter(({ task }) => task.top3Slot).map(({ date }) => date)).toEqual(['2026-12-23']);
  });

  it('одно место с двух устройств: видны оба дела', async () => {
    for (const title of ['А', 'Б']) await repos.tasks.create({ title, date: monday, top3Slot: 1 });
    expect((await titles()).filter(Boolean).sort()).toEqual(['А', 'Б']);
  });
});

it('заметка и цвет сохраняются', async () => {
  const task = await add({ note: 'Взять форму', color: 'blue' });
  expect(task).toMatchObject({ note: 'Взять форму', color: 'blue', done: false });
});
