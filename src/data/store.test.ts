import { afterEach, describe, expect, it } from 'vitest';
import { createDatabase } from './db';
import { deriveId, habitLogId, newId, taskOccurrenceId } from './ids';
import { compareVersions, RecordDeletedError, RecordNotFoundError, RecordOutdatedError } from './repository';
import type { InputOf, Note } from './schema';
import { createSettings, defineSetting } from './settings';
import { createDataStore, type DataStore } from './store';
import { z } from './zod';

let clock = 1_000;
const opened: DataStore[] = [];

function open(name = `test-${newId()}`): DataStore {
  const store = createDataStore({ db: createDatabase(name), now: () => clock });
  opened.push(store);
  return store;
}

afterEach(async () => {
  clock = 1_000;
  await Promise.all(opened.splice(0).map((store) => store.db.delete()));
});

const pending = async (store: DataStore) => (await store.outbox.outgoing()).map(({ row }) => row);

const doc = (text: string) => ({ type: 'doc', content: [{ type: 'text', text }] });

describe('репозиторий', () => {
  it('создаёт запись со значениями по умолчанию и строкой outbox', async () => {
    const store = open();
    const task = await store.repos.tasks.create({ title: 'Купить цветы' });

    expect(task).toMatchObject({ title: 'Купить цветы', date: null, done: false, createdAt: 1_000, deletedAt: null });
    expect(task.deviceId).toBe(await store.deviceId());
    expect(await pending(store)).toEqual([
      expect.objectContaining({ key: `tasks:${task.id}`, recordId: task.id, updatedAt: 1_000, base: null }),
    ]);
  });

  it('держит одну строку outbox на запись и последнюю версию', async () => {
    const store = open();
    const task = await store.repos.tasks.create({ title: 'А' });
    clock = 2_000;
    await store.repos.tasks.update(task.id, { title: 'Б' });
    clock = 3_000;
    await store.repos.tasks.update(task.id, (current) => ({ title: `${current.title}!` }));

    expect((await store.repos.tasks.get(task.id))?.title).toBe('Б!');
    const rows = await pending(store);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ updatedAt: 3_000, base: null });
  });

  it('правка всегда новее прежней версии, даже если часы отстали', async () => {
    const store = open();
    const task = await store.repos.tasks.create({ title: 'А' });
    clock = 10;
    expect((await store.repos.tasks.update(task.id, { title: 'Б' })).updatedAt).toBe(1_001);
  });

  it('не пишет ни запись, ни outbox, если данные неверны', async () => {
    const store = open();
    await expect(store.repos.tasks.create({ title: '' })).rejects.toThrow();
    await expect(store.repos.tasks.create({ title: 'А', startTime: '25:00' })).rejects.toThrow();
    const task = await store.repos.tasks.create({ title: 'А' });
    await expect(store.repos.tasks.update(task.id, { date: '2026-02-31' })).rejects.toThrow();

    expect(await store.db.tasks.count()).toBe(1);
    expect(await store.outbox.count()).toBe(1);
    expect((await store.repos.tasks.get(task.id))?.date).toBeNull();
  });

  it('откатывает запись, если outbox не записался', async () => {
    const store = open();
    store.db.outbox.hook('creating', () => {
      throw new Error('диск полон');
    });
    await expect(store.repos.notes.create({ title: 'Черновик' })).rejects.toThrow('диск полон');
    expect(await store.db.notes.count()).toBe(0);
  });

  it('удаляет мягко, скрывает из списка и возвращает', async () => {
    const store = open();
    const note = await store.repos.notes.create({ title: 'А' });
    await store.repos.notes.softDelete(note.id);
    expect(await store.repos.notes.list()).toEqual([]);
    expect(await store.repos.notes.list({ includeDeleted: true })).toHaveLength(1);
    expect(await store.outbox.count()).toBe(1);
    await store.repos.notes.restore(note.id);
    expect(await store.repos.notes.list()).toHaveLength(1);
  });

  it('фильтрует по индексу, диапазону и сортирует', async () => {
    const store = open();
    for (const date of ['2026-12-22', '2026-12-24', '2026-12-23', '2026-12-30']) {
      await store.repos.tasks.create({ title: date, date });
    }
    const week = await store.repos.tasks.list({
      range: { field: 'date', from: '2026-12-22', to: '2026-12-24' },
      sort: (a, b) => a.title.localeCompare(b.title),
    });
    expect(week.map((task) => task.title)).toEqual(['2026-12-22', '2026-12-23', '2026-12-24']);
    expect(await store.repos.tasks.list({ where: { field: 'date', equals: '2026-12-30' } })).toHaveLength(1);
  });

  it('сообщает о правке несуществующей записи', async () => {
    await expect(open().repos.goals.update(newId(), { title: 'А' })).rejects.toBeInstanceOf(RecordNotFoundError);
  });

  it('правка удалённой записи не теряет текст молча', async () => {
    const store = open();
    const note = await store.repos.notes.create({ title: 'А' });
    await store.repos.notes.softDelete(note.id);
    const deleted = await store.repos.notes.get(note.id);
    await expect(store.repos.notes.update(note.id, { title: 'Б' })).rejects.toBeInstanceOf(RecordDeletedError);
    clock = 5_000;
    await store.repos.notes.softDelete(note.id);
    expect(await store.repos.notes.get(note.id)).toEqual(deleted);
    await store.repos.notes.restore(note.id);
    expect(await store.repos.notes.update(note.id, { title: 'Б' })).toMatchObject({ title: 'Б', deletedAt: null });
  });

  it('atomically откатывает все изменения при ошибке', async () => {
    const store = open();
    await expect(
      store.atomically(async () => {
        await store.repos.folders.create({ name: 'Учёба' });
        await store.repos.notes.create({ title: 'Лекция' });
        throw new Error('стоп');
      }),
    ).rejects.toThrow('стоп');
    expect(await store.db.folders.count()).toBe(0);
    expect(await store.outbox.count()).toBe(0);
  });

  it('upsert с выведенным id не создаёт дубль и возвращает удалённое', async () => {
    const store = open();
    const habit = await store.repos.habits.create({ title: 'Вода' });
    const id = habitLogId(habit.id, '2026-12-23');
    await store.repos.habitLogs.upsert(id, { habitId: habit.id, date: '2026-12-23', count: 1 });
    await store.repos.habitLogs.softDelete(id);
    await store.repos.habitLogs.upsert(id, { habitId: habit.id, date: '2026-12-23', count: 2 });
    expect(await store.repos.habitLogs.list()).toEqual([expect.objectContaining({ id, count: 2 })]);
  });

  it('id устройства переживает повторное открытие базы', async () => {
    const name = `test-${newId()}`;
    const first = open(name);
    const id = await first.deviceId();
    first.db.close();
    expect(await open(name).deviceId()).toBe(id);
  });
});

describe('outbox', () => {
  it('ack убирает строку, а запись, изменённую во время отправки, оставляет', async () => {
    const store = open();
    const task = await store.repos.tasks.create({ title: 'А' });
    clock = 2_000;
    const edited = await store.repos.tasks.update(task.id, { title: 'Б' });

    const key = `tasks:${task.id}`;
    await store.outbox.ack(key, task);
    expect((await pending(store))[0]).toMatchObject({ updatedAt: 2_000, base: { updatedAt: 1_000 } });
    await store.outbox.ack(key, edited);
    expect(await store.outbox.count()).toBe(0);
  });

  it('строки с ошибкой ждут растущей паузы и не загораживают здоровые', async () => {
    const store = open();
    for (let index = 0; index < 5; index++) await store.repos.folders.create({ name: `плохая ${index}` });
    clock = 2_000;
    const good = await store.repos.folders.create({ name: 'хорошая' });
    const first = await store.outbox.outgoing(5);
    for (const { row } of first) await store.outbox.fail(row.key, 'отклонено');

    expect((await store.outbox.outgoing(5)).map(({ record }) => record.id)).toEqual([good.id]);
    expect(await store.outbox.count()).toBe(6);
    clock += 5_000;
    expect(await store.outbox.outgoing()).toHaveLength(6);
    const key = first[0]?.row.key ?? '';
    await store.outbox.fail(key, 'снова');
    clock += 9_999;
    expect(await store.outbox.outgoing()).toHaveLength(5);
    clock += 1;
    expect(await store.outbox.outgoing()).toHaveLength(6);
    await store.outbox.fail(key, 'снова');
    await store.outbox.retryNow();
    expect(await store.outbox.outgoing()).toHaveLength(6);
  });

  it('часы, переведённые назад, не задерживают ни новые строки, ни строки с ошибкой', async () => {
    const store = open();
    clock = 10_000_000;
    const fresh = await store.repos.tasks.create({ title: 'новая' });
    const failed = await store.repos.tasks.create({ title: 'с ошибкой' });
    await store.outbox.fail(`tasks:${failed.id}`, 'отклонено');
    clock = 5_000;
    expect((await store.outbox.outgoing()).map(({ record }) => record.id).sort()).toEqual([fresh.id, failed.id].sort());
  });

  it('новая правка снимает паузу своей записи', async () => {
    const store = open();
    const task = await store.repos.tasks.create({ title: 'А' });
    await store.outbox.fail(`tasks:${task.id}`, 'отклонено');
    expect(await store.outbox.outgoing()).toEqual([]);
    await store.repos.tasks.update(task.id, { title: 'Б' });
    expect((await store.outbox.outgoing())[0]).toMatchObject({ record: { title: 'Б' }, row: { attempts: 0, lastError: null } });
  });
});

describe('applyRemote', () => {
  /** Запись, которую уже знают оба устройства. */
  async function shared(input: InputOf<'notes'> = { title: 'Общая', content: doc('0') }) {
    const [a, b] = [open(), open()];
    const note = await a.repos.notes.create(input);
    await a.outbox.ack(`notes:${note.id}`, note);
    await b.repos.notes.applyRemote([note]);
    return { a, b, note };
  }

  it('не ставит чужую запись в очередь отправки', async () => {
    const { b, note } = await shared();
    expect(await b.repos.notes.get(note.id)).toEqual(note);
    expect(await b.outbox.count()).toBe(0);
  });

  it('новая версия побеждает, старая пропускается', async () => {
    const { a, b, note } = await shared();
    clock = 2_000;
    const newer = await a.repos.notes.update(note.id, { title: 'Новая' });
    expect(await b.repos.notes.applyRemote([newer])).toMatchObject({ skipped: 0, conflicts: [] });
    expect(await b.repos.notes.applyRemote([note])).toMatchObject({ skipped: 1, conflicts: [] });
    expect((await b.repos.notes.get(note.id))?.title).toBe('Новая');
  });

  it('при равном времени побеждает больший deviceId, порядок доставки не важен', async () => {
    const [a, b] = [open(), open()];
    const base = await a.repos.tasks.create({ title: 'А' });
    const low = { ...base, title: 'low', deviceId: 'a' };
    const high = { ...base, title: 'high', deviceId: 'b' };
    await a.repos.tasks.applyRemote([{ ...low, updatedAt: 9_000 }, { ...high, updatedAt: 9_000 }]);
    await b.repos.tasks.applyRemote([{ ...high, updatedAt: 9_000 }, { ...low, updatedAt: 9_000 }]);
    expect((await a.repos.tasks.get(base.id))?.title).toBe('high');
    expect((await b.repos.tasks.get(base.id))?.title).toBe('high');
    expect(compareVersions(high, low)).toBeGreaterThan(0);
  });

  it('удалённая запись сервера победила: правка заметки сохранена копией и ждёт отправки', async () => {
    const { a, b, note } = await shared();
    clock = 2_000;
    await b.repos.notes.update(note.id, { title: 'Правка Б', content: doc('Б') });
    clock = 3_000;
    const remote = await a.repos.notes.update(note.id, { content: doc('А') });

    const result = await b.repos.notes.applyRemote([remote]);
    expect(result.conflicts).toMatchObject([{ winner: 'remote', lost: { title: 'Правка Б' } }]);
    const notes = await b.repos.notes.list();
    expect(notes).toHaveLength(2);
    const copy = notes.find((item) => item.conflictOf === note.id) as Note;
    expect(copy.content).toEqual(doc('Б'));
    expect((await pending(b)).map((row) => row.recordId)).toEqual([copy.id]);
  });

  it('локальная правка победила: версия сервера сохранена копией один раз', async () => {
    const { a, b, note } = await shared();
    clock = 2_000;
    const remote = await a.repos.notes.update(note.id, { content: doc('А') });
    clock = 3_000;
    await b.repos.notes.update(note.id, { content: doc('Б') });

    expect((await b.repos.notes.applyRemote([remote])).conflicts).toHaveLength(1);
    expect((await b.repos.notes.applyRemote([remote])).conflicts).toHaveLength(0);
    expect(await b.repos.notes.list()).toHaveLength(2);
    expect((await b.repos.notes.get(note.id))?.content).toEqual(doc('Б'));
  });

  it('эхо собственной отправки и уже известная версия не считаются конфликтом', async () => {
    const { a, b, note } = await shared();
    clock = 2_000;
    const pushed = await a.repos.notes.update(note.id, { content: doc('1') });
    clock = 3_000;
    await a.repos.notes.update(note.id, { content: doc('2') });
    expect((await a.repos.notes.applyRemote([pushed])).conflicts).toEqual([]);

    await b.repos.notes.update(note.id, { content: doc('Б') });
    expect((await b.repos.notes.applyRemote([note])).conflicts).toEqual([]);
    expect(await b.repos.notes.list()).toHaveLength(1);
  });

  it('отклоняет испорченную запись и применяет остальные', async () => {
    const { b, note } = await shared();
    const good = { ...note, id: newId(), title: 'Вторая' };
    const result = await b.repos.notes.applyRemote([{ id: 'нет' }, good]);
    expect(result.rejected).toHaveLength(1);
    expect(result.applied.map((item) => item.title)).toEqual(['Вторая']);
  });
});

it('правка поверх нашей отправленной версии не конфликт, даже если подтверждение потерялось', async () => {
  const [a, b] = [open(), open()];
  const note = await a.repos.notes.create({ title: 'А', content: doc('1') });
  // Сервер принял запись, но ответ до `a` не дошёл.
  await b.repos.notes.applyRemote([note]);
  clock = 2_000;
  await b.repos.notes.update(note.id, { content: doc('1 и дополнение') });
  const [sent] = await b.outbox.outgoing();
  expect(sent?.record.base).toEqual({ updatedAt: 1_000, deviceId: note.deviceId });

  expect((await a.repos.notes.applyRemote([sent?.record])).conflicts).toEqual([]);
  expect(await a.repos.notes.list()).toMatchObject([{ content: doc('1 и дополнение') }]);
  expect(await a.outbox.count()).toBe(0);
  expect(await a.repos.notes.get(note.id)).not.toHaveProperty('base');
});

it('после потерянного ответа отправка раньше приёма не создаёт лишнюю копию', async () => {
  const history = new Set<string>();
  let current: (Note & { base?: unknown }) | undefined;
  /** Договор с сервером: уже виденную версию подтверждает ещё раз, хотя сейчас хранит новее. */
  const push = async (store: DataStore, answerArrives = true) => {
    for (const { row, record } of await store.outbox.outgoing()) {
      history.add(`${record.updatedAt}:${record.deviceId}`);
      if (!current || compareVersions(record, current) > 0) current = record as unknown as Note;
      if (answerArrives) await store.outbox.ack(row.key, record);
    }
  };
  const pull = (store: DataStore) => store.applyRemote('notes', current ? [current] : []);

  const [a, b] = [open(), open()];
  const note = await a.repos.notes.create({ title: 'А', content: doc('1') });
  await push(a, false);
  await pull(b);
  for (const text of ['1 2', '1 2 3']) {
    clock += 1_000;
    await b.repos.notes.update(note.id, { content: doc(text) });
    // Две отправки: у последней `base` уже не наша версия.
    await push(b);
  }
  await push(a);
  expect((await pull(a)).conflicts).toEqual([]);
  expect(await a.repos.notes.list()).toMatchObject([{ content: doc('1 2 3') }]);
  expect(history.size).toBe(3);
});

it('отметки повторов, сделанные без сети на двух устройствах, сходятся на обоих', async () => {
  const [a, b] = [open(), open()];
  const gym = await a.repos.tasks.create({ title: 'Зал', date: '2026-12-21', recurrence: { freq: 'daily' } });
  await b.repos.tasks.applyRemote([gym]);
  const mark = (store: DataStore, date: string, status: 'done' | 'skipped') =>
    store.repos.taskOccurrences.upsert(taskOccurrenceId(gym.id, date), { taskId: gym.id, date, status });

  await mark(a, '2026-12-21', 'done');
  await mark(a, '2026-12-23', 'done');
  clock = 2_000;
  await mark(b, '2026-12-22', 'done');
  await mark(b, '2026-12-23', 'skipped');

  const records = async (store: DataStore) =>
    (await store.outbox.outgoing()).filter(({ row }) => row.table === 'taskOccurrences').map(({ record }) => record);
  const [fromA, fromB] = [await records(a), await records(b)];
  await a.repos.taskOccurrences.applyRemote(fromB);
  await b.repos.taskOccurrences.applyRemote(fromA);

  const seen = async (store: DataStore) =>
    (await store.repos.taskOccurrences.list({ where: { field: 'taskId', equals: gym.id } }))
      .map(({ date, status }) => `${date} ${status}`)
      .sort();
  expect(await seen(a)).toEqual(['2026-12-21 done', '2026-12-22 done', '2026-12-23 skipped']);
  expect(await seen(b)).toEqual(await seen(a));
});

describe('данные от версии новее', () => {
  it('незнакомые поля, в том числе вложенные, переживают приём, правку и отправку', async () => {
    const [a, b] = [open(), open()];
    const task = await a.repos.tasks.create({ title: 'А', recurrence: { freq: 'daily' } });
    const newer = { ...task, mood: 'бодро', recurrence: { ...task.recurrence, exceptOn: ['2027-01-01'] } };
    await b.repos.tasks.applyRemote([newer]);
    clock = 2_000;
    await b.repos.tasks.update(task.id, { title: 'Б' });
    expect((await b.outbox.outgoing())[0]?.record).toMatchObject({
      title: 'Б',
      mood: 'бодро',
      recurrence: { freq: 'daily', exceptOn: ['2027-01-01'] },
    });
  });

  it('непонятное значение ждёт в карантине и применяется, когда приложение его поймёт', async () => {
    const [a, b] = [open(), open()];
    const task = await a.repos.tasks.create({ title: 'А', recurrence: { freq: 'daily' } });
    const strange = { ...task, updatedAt: 5_000, recurrence: { ...task.recurrence, freq: 'yearly' } };
    const result = await b.applyRemote('tasks', [task, strange]);
    expect(result.rejected).toHaveLength(1);
    expect((await b.repos.tasks.get(task.id))?.updatedAt).toBe(1_000);
    expect(await b.db.quarantine.toArray()).toMatchObject([{ key: `tasks:${task.id}`, raw: strange }]);

    await b.retryQuarantine();
    expect(await b.db.quarantine.count()).toBe(1);

    // «Обновление»: значение стало допустимым.
    await b.db.quarantine.update(`tasks:${task.id}`, { raw: { ...strange, recurrence: task.recurrence } });
    await b.retryQuarantine();
    expect((await b.repos.tasks.get(task.id))?.updatedAt).toBe(5_000);
    expect(await b.db.quarantine.count()).toBe(0);
    expect(await b.outbox.count()).toBe(0);
  });

  it('карантин хранит самую новую версию и пустеет, когда пришла понятная', async () => {
    const store = open();
    const id = newId();
    const strange = (updatedAt: number) => ({ id, updatedAt, title: 1 });
    await store.applyRemote('notes', [strange(3_000), strange(2_000)]);
    expect((await store.db.quarantine.toArray()).map(({ raw }) => raw)).toEqual([strange(3_000)]);
    const good = await open().repos.notes.create({ title: 'А' });
    await store.applyRemote('notes', [{ ...good, id, updatedAt: 2_500 }]);
    expect(await store.db.quarantine.count()).toBe(1);
    await store.applyRemote('notes', [{ ...good, id, updatedAt: 4_000 }]);
    expect(await store.db.quarantine.count()).toBe(0);
  });

  /** Запись, которую эта версия приложения не понимает, новее местной. */
  async function outdated(edit?: InputOf<'notes'>) {
    const [a, b] = [open(), open()];
    const note = await a.repos.notes.create({ title: 'Общая', content: doc('0') });
    await b.repos.notes.applyRemote([note]);
    clock = 2_000;
    if (edit) await b.repos.notes.update(note.id, edit);
    clock = 3_000;
    const strange = { ...note, updatedAt: 2_500, title: 'Из новой версии', color: 'ultraviolet' };
    await b.applyRemote('notes', [strange]);
    return { b, note, strange };
  }

  it('правка старой версии не побеждает молча запись из карантина', async () => {
    const { b, note } = await outdated();
    await expect(b.repos.notes.update(note.id, { title: 'Поверх' })).rejects.toBeInstanceOf(RecordOutdatedError);
    await expect(b.repos.notes.softDelete(note.id)).rejects.toBeInstanceOf(RecordOutdatedError);
    await expect(b.repos.notes.upsert(note.id, { title: 'Поверх' })).rejects.toBeInstanceOf(RecordOutdatedError);
    expect((await b.repos.notes.get(note.id))?.title).toBe('Общая');
    expect(await b.outbox.count()).toBe(0);
  });

  it('правка, сделанная до прихода такой записи, ждёт обновления, и обе версии сохраняются', async () => {
    const { b, note, strange } = await outdated({ content: doc('моё') });
    expect(await b.outbox.outgoing()).toEqual([]);
    expect(await b.outbox.count()).toBe(1);

    await b.db.quarantine.update(`notes:${note.id}`, { raw: { ...strange, color: 'violet' } });
    await b.retryQuarantine();
    const notes = await b.repos.notes.list();
    expect(notes.map(({ title }) => title).sort()).toEqual(['Из новой версии', 'Общая (копия из-за конфликта)']);
    expect(await b.outbox.outgoing()).toHaveLength(1);
  });

  it('старая непонятная версия не мешает работать с новой', async () => {
    const store = open();
    const note = await store.repos.notes.create({ title: 'А' });
    await store.applyRemote('notes', [{ ...note, updatedAt: 500, color: 'ultraviolet' }]);
    clock = 2_000;
    expect(await store.repos.notes.update(note.id, { title: 'Б' })).toMatchObject({ title: 'Б' });
    expect(await store.db.quarantine.count()).toBe(0);
  });

  it('незнакомая таблица не теряется и не мешает остальным', async () => {
    const store = open();
    await store.applyRemote('moods', [{ id: newId(), value: 5 }]);
    await store.retryQuarantine();
    expect(await store.db.quarantine.toArray()).toMatchObject([{ table: 'moods', raw: { value: 5 } }]);
  });

  it('карантин откатывается вместе с курсором', async () => {
    const store = open();
    await expect(
      store.atomically(async () => {
        await store.applyRemote('notes', [{ id: 'нет' }]);
        await store.db.syncState.put({ key: 'cursor', value: 1 });
        throw new Error('обрыв');
      }),
    ).rejects.toThrow('обрыв');
    expect([await store.db.quarantine.count(), await store.db.syncState.count()]).toEqual([0, 0]);
  });
});

it('три устройства с отставшими часами и потерянными ответами сходятся, текст не теряется', async () => {
  for (let seed = 1; seed <= 12; seed++) {
    let state = seed * 7_919;
    const random = () => (state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7fffffff) / 0x7fffffff;
    const pick = (count: number) => Math.floor(random() * count);
    const clients = [0, 3, -3].map((skew) => {
      const store = createDataStore({ db: createDatabase(`fuzz-${newId()}`), now: () => clock + skew });
      opened.push(store);
      return store;
    });
    const server = new Map<string, Note>();
    const written = new Set<string>();
    const sync = async (index: number, reliable: boolean) => {
      const client = clients[index] as DataStore;
      await client.applyRemote('notes', [...server.values()]);
      for (const { row, record } of await client.outbox.outgoing()) {
        const current = server.get(record.id);
        if (!current || compareVersions(record, current) > 0) server.set(record.id, record as unknown as Note);
        if (reliable || random() > 0.3) await client.outbox.ack(row.key, record);
      }
    };
    const note = await (clients[0] as DataStore).repos.notes.create({ title: 'Н', content: doc('начало') });
    for (const index of [0, 1, 2]) await sync(index, true);
    for (let step = 0; step < 20; step++) {
      clock += pick(3);
      const index = pick(3);
      if (random() < 0.5) {
        const text = `${seed}-${step}`;
        written.add(text);
        await (clients[index] as DataStore).repos.notes.update(note.id, { content: doc(text) });
      } else await sync(index, false);
    }
    for (let round = 0; round < 4; round++) {
      for (const index of [0, 1, 2]) {
        clock += 1;
        await sync(index, true);
      }
    }
    const states = await Promise.all(
      clients.map(async ({ repos }) => (await repos.notes.list({ sort: (a, b) => a.id.localeCompare(b.id) })).map((item) => [item.id, item.content])),
    );
    expect(states[1], `набор ${seed}`).toEqual(states[0]);
    expect(states[2], `набор ${seed}`).toEqual(states[0]);
    expect(await Promise.all(clients.map(({ outbox }) => outbox.count()))).toEqual([0, 0, 0]);
    const copies = states[0]?.map(([, content]) => JSON.stringify(content)) ?? [];
    expect(new Set(copies).size, 'одинаковых копий нет').toBe(copies.length);
  }
}, 30_000);

describe('настройки', () => {
  const hidden = defineSetting({ key: 'today.hidden', schema: z.array(z.string()), fallback: [], scope: 'synced' });
  const width = defineSetting({ key: 'ui.width', schema: z.number(), fallback: 10, scope: 'device' });

  it('общая попадает в outbox, настройка устройства нет', async () => {
    const store = open();
    const settings = createSettings(store);
    expect(await settings.getSetting(hidden)).toEqual([]);
    await settings.setSetting(hidden, ['a']);
    await settings.setSetting(hidden, ['b']);
    await settings.setSetting(width, 20);
    expect(await settings.getSetting(hidden)).toEqual(['b']);
    expect(await settings.getSetting(width)).toBe(20);
    expect(await store.outbox.count()).toBe(1);
  });

  it('правки подряд складываются, а не затирают друг друга', async () => {
    const settings = createSettings(open());
    await Promise.all(['a', 'b', 'c'].map((id) => settings.updateSetting(hidden, (list) => [...list, id])));
    expect((await settings.getSetting(hidden)).sort()).toEqual(['a', 'b', 'c']);
  });

  it('испорченное значение заменяется запасным', async () => {
    const store = open();
    await store.db.deviceSettings.put({ key: 'ui.width', value: 'широко' });
    expect(await createSettings(store).getSetting(width)).toBe(10);
  });
});

describe('id', () => {
  it('deriveId одинаков для одинаковых частей и не сталкивается', () => {
    expect(deriveId('a', 'b')).toBe(deriveId('a', 'b'));
    expect(deriveId('ab', '')).not.toBe(deriveId('a', 'b'));
    const ids = new Set(Array.from({ length: 100_000 }, (_, index) => deriveId('habitLogs', index)));
    expect(ids.size).toBe(100_000);
    expect(() => z.uuid().parse(deriveId('a'))).not.toThrow();
    expect(() => z.uuid().parse(newId())).not.toThrow();
  });
});

it('схема открывается и содержит локальные таблицы', async () => {
  const { db } = open();
  await db.open();
  expect(db.tables.map((table) => table.name)).toEqual(
    expect.arrayContaining(['notes', 'metricSnapshots', 'outbox', 'syncState', 'campusCache', 'deviceSettings']),
  );
});
