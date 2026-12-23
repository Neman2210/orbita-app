import { afterEach, describe, expect, it } from 'vitest';
import { createDatabase } from './db';
import { deriveId, habitLogId, newId } from './ids';
import { compareVersions, RecordNotFoundError } from './repository';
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

const doc = (text: string) => ({ type: 'doc', content: [{ type: 'text', text }] });

describe('репозиторий', () => {
  it('создаёт запись со значениями по умолчанию и строкой outbox', async () => {
    const store = open();
    const task = await store.repos.tasks.create({ title: 'Купить цветы' });

    expect(task).toMatchObject({ title: 'Купить цветы', date: null, done: false, createdAt: 1_000, deletedAt: null });
    expect(task.deviceId).toBe(await store.deviceId());
    expect(await store.outbox.pending()).toEqual([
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
    const rows = await store.outbox.pending();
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
    expect((await store.outbox.pending())[0]).toMatchObject({ updatedAt: 2_000, base: { updatedAt: 1_000 } });
    await store.outbox.ack(key, edited);
    expect(await store.outbox.count()).toBe(0);
  });

  it('fail считает попытки', async () => {
    const store = open();
    const task = await store.repos.tasks.create({ title: 'А' });
    await store.outbox.fail(`tasks:${task.id}`, 'нет сети');
    expect((await store.outbox.pending())[0]).toMatchObject({ attempts: 1, lastError: 'нет сети' });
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
    expect((await b.outbox.pending()).map((row) => row.recordId)).toEqual([copy.id]);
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
