import { beforeEach, describe, expect, it } from 'vitest';
import { repos, store, type SyncedTable } from '@/data';
import { addDays } from '@/lib/date';
import { bringToday, createTask, deleteTask, emptyDraft, moveTask, nudged, nudgeTask, saveTask, draftOf, setDone, setTop3, top3Of, type TaskDraft } from './actions';
import { taskItems, type TaskItem } from './items';
import { nextOccurrence } from './recurrence';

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

describe('повтор: месяц и другая неделя', () => {
  const monthly = (day: string) => add({ date: day, recurrence: { freq: 'monthly', interval: 1, weekdays: [], until: null } });
  const longDays = Array.from({ length: 200 }, (_, index) => addDays('2026-12-01', index));
  const loadLong = async () => taskItems(await repos.tasks.list(), await repos.taskOccurrences.list(), longDays).sort((a, b) => a.date.localeCompare(b.date));

  it('правка 28 февраля не переносит серию 31-го числа на 28-е', async () => {
    await monthly('2026-12-31');
    const february = (await loadLong()).find(({ date }) => date === '2027-02-28');
    if (!february) throw new Error('Нет повтора');
    await saveTask(february, { ...draftOf(february), title: 'Аренда' }, 'following');
    expect((await loadLong()).map(({ date, title }) => `${date} ${title}`)).toEqual([
      '2026-12-31 Зал', '2027-01-31 Зал', '2027-02-28 Аренда', '2027-03-31 Аренда', '2027-04-30 Аренда', '2027-05-31 Аренда',
    ]);
  });

  it('перенос среды на среду следующей недели двигает всю серию', async () => {
    await addGym();
    await moveTask(await on('2026-12-23'), { date: '2026-12-30', startTime: '07:00', endTime: '08:00' }, 'following');
    expect(await shown()).toEqual(['12-21 07:00', '12-30 07:00', '01-01 07:00', '01-04 07:00']);
  });

  it('туда и обратно: повтор не пропадает', async () => {
    await add({ date: monday, startTime: '07:00', endTime: '08:00', recurrence: { freq: 'daily', interval: 1, weekdays: [], until: '2026-12-26' } });
    const before = await shown();
    await moveTask(await on('2026-12-23'), { date: '2026-12-24', startTime: '07:00', endTime: '08:00' }, 'following');
    expect(await shown()).toEqual(before.filter((line) => !line.startsWith('12-23')));
    await moveTask(await on('2026-12-24'), { date: '2026-12-23', startTime: '07:00', endTime: '08:00' }, 'following');
    expect(await shown()).toEqual(before);
  });

  it('последний повтор можно унести за конец серии', async () => {
    await add({ ...gym, recurrence: { ...gym.recurrence, weekdays: [1], until: '2026-12-28' } });
    await moveTask(await on('2026-12-28'), { date: '2027-01-05', startTime: '07:00', endTime: '08:00' }, 'following');
    expect(await shown()).toEqual(['12-21 07:00', '01-05 07:00']);
  });

  describe('правка раннего дня не трогает отметки следующей части', () => {
    const at = (date: string, startTime: string) => ({ date, startTime, endTime: '23:00' });
    const split = async () => {
      await add({ date: monday, startTime: '07:00', endTime: '08:00', recurrence: { freq: 'daily', interval: 1, weekdays: [], until: '2026-12-30' } });
      await moveTask(await on('2026-12-26'), at('2026-12-26', '09:00'), 'following');
    };
    const cases: [string, () => Promise<unknown>, string[]][] = [
      ['вынесен', async () => moveTask(await on('2026-12-28'), at('2026-12-28', '20:00')), ['12-28 20:00']],
      ['удалён', async () => deleteTask(await on('2026-12-28')), []],
      ['сделан', async () => setDone(await on('2026-12-28'), true), ['12-28 09:00+']],
    ];
    const expected = (own: string[]) => [
      '12-21 07:00', '12-22 07:00', '12-23 07:00', '12-24 10:00', '12-25 10:00', '12-26 09:00', '12-27 09:00', ...own, '12-29 09:00', '12-30 09:00',
    ];

    it.each(cases)('перенос с 24-го, 28-е %s', async (_, change, own) => {
      await split();
      await change();
      await moveTask(await on('2026-12-24'), at('2026-12-24', '10:00'), 'following');
      expect(await shown()).toEqual(expected(own));
    });

    it.each(cases)('правка с первого дня, 28-е %s', async (_, change, own) => {
      await split();
      await change();
      await moveTask(await on(monday), at('2026-12-22', '10:00'), 'following');
      expect((await shown()).slice(-4 - own.length)).toEqual(expected(own).slice(-4 - own.length));
    });

    it.each(cases)('удаление с 24-го и отмена, 28-е %s', async (_, change, own) => {
      await split();
      await change();
      const before = await shown();
      const undo = await deleteTask(await on('2026-12-24'), 'following');
      expect(await shown()).toEqual(['12-21 07:00', '12-22 07:00', '12-23 07:00', '12-26 09:00', '12-27 09:00', ...own, '12-29 09:00', '12-30 09:00']);
      await undo();
      expect(await shown()).toEqual(before);
    });
  });

  it('часть серии, унесённая за следующую, не прячет её', async () => {
    await add({ date: monday, startTime: '07:00', endTime: '08:00', recurrence: { freq: 'daily', interval: 1, weekdays: [], until: '2027-01-08' } });
    await moveTask(await on('2026-12-30'), { date: '2026-12-30', startTime: '09:00', endTime: '10:00' }, 'following');
    await moveTask(await on('2026-12-29'), { date: '2027-01-07', startTime: '07:00', endTime: '08:00' }, 'following');
    const lines = await shown();
    expect(lines.filter((line) => line.endsWith('09:00'))).toHaveLength(10);
    expect(lines).toContain('01-07 07:00');
  });

  it('вынесенный повтор, ставший серией, не спорит с прежней', async () => {
    const { id } = await addGym();
    await moveTask(await on('2026-12-23'), { date: '2026-12-24', startTime: '09:00', endTime: '10:00' });
    const single = await on('2026-12-24');
    await saveTask(single, { ...draftOf(single), recurrence: { freq: 'weekly', interval: 1, weekdays: [4], until: null } });
    expect((await load()).filter(({ task }) => task.id === id)).toHaveLength(6);
  });

  it('nextOccurrence без повторов заканчивается', () => {
    expect(nextOccurrence({ date: '2026-12-31', recurrence: { freq: 'monthly', interval: 1, weekdays: [], until: '2027-01-15' } }, '2027-01-01')).toBeNull();
  });
});

/** Два устройства начинают с одного состояния, правят без сети и обмениваются записями в обе стороны. */
describe('два устройства без сети', () => {
  const tables = ['tasks', 'taskOccurrences'] as const satisfies readonly SyncedTable[];
  type Copy = Record<(typeof tables)[number], object[]>;
  const copy = async (deviceId: string | null): Promise<Copy> => {
    const read = async (table: (typeof tables)[number]) => {
      const records: { deviceId: string }[] = await repos[table].list({ includeDeleted: true });
      return records.map((record) => ({ ...record, deviceId: deviceId ?? record.deviceId }));
    };
    return { tasks: await read('tasks'), taskOccurrences: await read('taskOccurrences') };
  };
  const reset = async (state: Copy) => {
    for (const table of tables) await store.db.table(table).clear();
    await store.db.outbox.clear();
    for (const table of tables) await store.applyRemote(table, state[table]);
  };
  const receive = async (state: Copy) => {
    for (const table of tables) await store.applyRemote(table, state[table]);
  };

  /** Что видно на каждом устройстве после обмена. Обязано совпасть. */
  async function merge(onA: () => Promise<unknown>, onB: () => Promise<unknown>): Promise<string[]> {
    const start = await copy(null);
    await onA();
    const a = await copy('a');
    await reset(start);
    await new Promise((resolve) => setTimeout(resolve, 5));
    await onB();
    const b = await copy('b');
    await receive(a);
    const seenByB = await shown();
    await reset(a);
    await receive(b);
    expect(await shown()).toEqual(seenByB);
    return seenByB;
  }
  const move = (from: string, date: string, startTime: string) => async () =>
    moveTask(await on(from), { date, startTime, endTime: '23:00' }, 'following');
  const daily = () => add({ date: monday, startTime: '07:00', endTime: '08:00', recurrence: { freq: 'daily', interval: 1, weekdays: [], until: '2026-12-27' } });

  it('одинаковый перенос не удваивает серию', async () => {
    await addGym();
    expect(await merge(move('2026-12-23', '2026-12-24', '09:00'), move('2026-12-23', '2026-12-24', '09:00'))).toEqual([
      '12-21 07:00', '12-24 09:00', '12-25 09:00', '12-28 09:00', '12-31 09:00', '01-01 09:00', '01-04 09:00',
    ]);
  });

  it('разные правки с одного дня: побеждает поздняя, двойников нет', async () => {
    await daily();
    expect(await merge(move('2026-12-23', '2026-12-23', '09:00'), move('2026-12-23', '2026-12-23', '10:00'))).toEqual([
      '12-21 07:00', '12-22 07:00', '12-23 10:00', '12-24 10:00', '12-25 10:00', '12-26 10:00', '12-27 10:00',
    ]);
  });

  it.each([
    ['23-е раньше 25-го', '2026-12-23', '09:00', '2026-12-25', '10:00'],
    ['25-е раньше 23-го', '2026-12-25', '10:00', '2026-12-23', '09:00'],
  ])('разные правки с разных дней: каждый день один раз, %s', async (_, dayA, timeA, dayB, timeB) => {
    await daily();
    expect(await merge(move(dayA, dayA, timeA), move(dayB, dayB, timeB))).toEqual([
      '12-21 07:00', '12-22 07:00', '12-23 09:00', '12-24 09:00', '12-25 10:00', '12-26 10:00', '12-27 10:00',
    ]);
  });

  it('перенос вперёд и правка позже: унесённый день не возвращается', async () => {
    await add({ ...gym, date: '2026-12-16', recurrence: { ...gym.recurrence, weekdays: [3] } });
    expect(await merge(move('2026-12-23', '2026-12-24', '09:00'), move('2026-12-30', '2026-12-30', '10:00'))).toEqual(
      expect.not.arrayContaining(['12-23 07:00']),
    );
  });

  it('отметка и вынос повтора на одном устройстве видны после разделения на другом', async () => {
    await daily();
    const lines = await merge(move('2026-12-23', '2026-12-23', '09:00'), async () => {
      await setDone(await on('2026-12-25'), true);
      await moveTask(await on('2026-12-26'), { date: '2026-12-26', startTime: '20:00', endTime: '21:00' }, 'one');
    });
    expect(lines).toEqual(['12-21 07:00', '12-22 07:00', '12-23 09:00', '12-24 09:00', '12-25 09:00+', '12-26 20:00', '12-27 09:00']);
    // Такую отметку можно и снять.
    await setDone(await on('2026-12-25'), false);
    expect(await shown()).toContain('12-25 09:00');
  });

  it('один и тот же повтор вынесли на обоих, один из них после разделения', async () => {
    await daily();
    const lines = await merge(
      async () => {
        await move('2026-12-23', '2026-12-23', '09:00')();
        await moveTask(await on('2026-12-25'), { date: '2026-12-25', startTime: '19:00', endTime: '20:00' }, 'one');
      },
      async () => moveTask(await on('2026-12-25'), { date: '2026-12-25', startTime: '20:00', endTime: '21:00' }, 'one'),
    );
    expect(lines.filter((line) => line.startsWith('12-25'))).toEqual(['12-25 20:00']);
  });
});

it('вынос повтора берёт отметку из базы, а не из открытой формы', async () => {
  await addGym();
  const stale = await on('2026-12-23');
  await setDone(stale, true);
  await saveTask(stale, { ...draftOf(stale), title: 'Зал и бассейн' }, 'one');
  expect((await on('2026-12-23')).done).toBe(true);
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

  it('дело прошлого дня на сегодня: прошедшее время снимается, будущее остаётся, отмена возвращает всё', async () => {
    const today = '2026-12-22';
    const early = await add({ title: 'Рано', date: monday, startTime: '10:00', endTime: '11:00' });
    await repos.tasks.update(early.id, { top3Slot: 1 });
    const late = await add({ title: 'Поздно', date: monday, startTime: '18:00', endTime: '19:00' });
    const { undo } = await bringToday(early.id, today, 12 * 60);
    await bringToday(late.id, today, 12 * 60);
    expect(await repos.tasks.get(early.id)).toMatchObject({ date: today, startTime: null, endTime: null, top3Slot: null });
    expect(await repos.tasks.get(late.id)).toMatchObject({ date: today, startTime: '18:00', endTime: '19:00' });
    await undo();
    expect(await repos.tasks.get(early.id)).toMatchObject({ date: monday, startTime: '10:00', endTime: '11:00', top3Slot: 1 });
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
