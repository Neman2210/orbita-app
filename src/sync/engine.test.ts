import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import Dexie from 'dexie';
import type { JsonValue, Note } from '@/data';
import type { DataStore } from '@/data/store';
import { AccountChangedError, syncOnce } from './engine';
import { limits, SyncError, type SyncTransport } from './protocol';
import { linkAccount, readCursor, readQueue } from './state';
import { Crash, crashing, createClient, createRandom, flaky } from './testing/clients';
import { MemoryServer } from './testing/memoryServer';
import { createSqlServer } from './testing/sqlServer';

let clock = 1_000;
const opened: DataStore[] = [];
const open = async (skew = 0) => {
  const store = await createClient(() => Math.max(0, clock + skew));
  opened.push(store);
  return store;
};
const close = () => Promise.all(opened.splice(0).map(({ db }) => db.delete()));
afterEach(async () => {
  clock = 1_000;
  await close();
});

const doc = (text: string): JsonValue => ({ type: 'doc', content: [{ type: 'text', text }] });
const textOf = (note: Note) => (note.content as { content: { text: string }[] } | null)?.content[0]?.text ?? '';
const account = 'общая';

function pair() {
  const server = new MemoryServer();
  const transport = server.connect(account);
  return { server, transport, sync: (store: DataStore) => syncOnce(store, transport, account) };
}

/** Всё видимое и удалённое, без того, что у каждого устройства своё. */
async function snapshot(store: DataStore) {
  const notes = await store.repos.notes.list({ includeDeleted: true });
  const tasks = await store.repos.tasks.list({ includeDeleted: true });
  return [...notes.map((note) => (note.deletedAt === null ? note : { ...note, title: '', content: null, plainText: '' })), ...tasks].sort(
    (a, b) => a.id.localeCompare(b.id),
  );
}

describe('проход синхронизации', () => {
  it('переносит записи между устройствами и двигает курсор', async () => {
    const { sync } = pair();
    const [a, b] = [await open(), await open()];
    const note = await a.repos.notes.create({ title: 'А', content: doc('1') });
    await sync(a);
    await sync(b);
    expect(await b.repos.notes.get(note.id)).toEqual(note);
    expect([await a.outbox.count(), await b.outbox.count(), await readCursor(b)]).toEqual([0, 0, 1]);
  });

  it('первый вход: данные есть и здесь, и на сервере', async () => {
    const { sync, server } = pair();
    const [a, b] = [await open(), await open()];
    for (let index = 0; index < limits.items + 20; index++) await a.repos.tasks.create({ title: `a${index}` });
    await b.repos.tasks.create({ title: 'b' });
    await sync(a);
    await sync(b);
    await sync(a);
    expect(await snapshot(a)).toEqual(await snapshot(b));
    expect(server.dump(account)).toHaveLength(limits.items + 21);
  });

  it('побеждает более новая правка, а перекрытый ею текст остаётся копией, в каком бы порядке ни пришли', async () => {
    for (const firstPushes of ['старая', 'новая']) {
      const { sync } = pair();
      const [a, b] = [await open(), await open()];
      const note = await a.repos.notes.create({ title: 'Н', content: doc('0') });
      await sync(a);
      await sync(b);
      clock += 10;
      await a.repos.notes.update(note.id, { content: doc('старая') });
      clock += 10;
      await b.repos.notes.update(note.id, { content: doc('новая') });
      for (const store of firstPushes === 'старая' ? [a, b, a, b] : [b, a, b, a]) await sync(store);
      const notes = await a.repos.notes.list();
      expect(notes.map(textOf).sort(), firstPushes).toEqual(['новая', 'старая']);
      expect(textOf((await a.repos.notes.get(note.id)) as Note)).toBe('новая');
      expect(await snapshot(a)).toEqual(await snapshot(b));
    }
  });

  it('отказ одной записи не мешает остальным и ждёт паузы', async () => {
    const { server, sync } = pair();
    const store = await open();
    await store.repos.notes.create({ title: 'большая', plainText: 'ы'.repeat(limits.recordBytes) });
    await store.repos.notes.create({ title: 'обычная' });
    await sync(store);
    expect(server.dump(account)).toMatchObject([{ title: 'обычная' }]);
    expect(await readQueue(store)).toMatchObject({ waiting: 0, rejected: 1, rejectedWhy: expect.stringContaining('1 МБ') as string });
  });

  it('пачка больше предела уходит частями', async () => {
    const { server, sync } = pair();
    const store = await open();
    const plainText = 'x'.repeat(900_000);
    for (let index = 0; index < 8; index++) await store.repos.notes.create({ title: String(index), plainText });
    await sync(store);
    expect(server.dump(account)).toHaveLength(8);
  });

  it('обрыв при приёме откатывает и записи, и курсор', async () => {
    const { sync, transport } = pair();
    const [a, b] = [await open(), await open()];
    await a.repos.tasks.create({ title: 'А' });
    await sync(a);
    await expect(syncOnce(crashing(b, () => true), transport, account)).rejects.toBeInstanceOf(Crash);
    expect([await b.db.tasks.count(), await readCursor(b)]).toEqual([0, 0]);
    await sync(b);
    expect(await b.db.tasks.count()).toBe(1);
  });

  it('ответ, пришедший после смены учётной записи, не попадает в её данные', async () => {
    const { transport, sync } = pair();
    const [a, b] = [await open(), await open()];
    await a.repos.tasks.create({ title: 'чужое' });
    await sync(a);
    const late: SyncTransport = {
      push: (items) => transport.push(items),
      async pull(after) {
        const page = await transport.pull(after);
        await linkAccount(b, { id: 'другая', email: '' }, 'replace');
        return page;
      },
    };
    await expect(syncOnce(b, late, account)).rejects.toBeInstanceOf(AccountChangedError);
    expect(await b.db.tasks.count()).toBe(0);
  });

  it('устройство связали заново до отправки: ничего не уходит', async () => {
    for (const mode of ['merge', 'replace'] as const) {
      const { server, sync } = pair();
      const store = await open();
      await linkAccount(store, { id: 'другая', email: '' }, mode);
      await store.repos.tasks.create({ title: 'уже не этой записи' });
      await expect(sync(store), mode).rejects.toBeInstanceOf(AccountChangedError);
      expect(server.dump(account), mode).toEqual([]);
      expect(await store.outbox.count(), mode).toBe(1);
    }
  });

  it('привязка сверяется в одной транзакции с чтением очереди', async () => {
    const { sync } = pair();
    const store = await open();
    const outgoing = store.outbox.outgoing.bind(store.outbox);
    const seen: string[][] = [];
    store.outbox.outgoing = (limit) => {
      // `syncState` читает только сверка: значит транзакция общая с ней.
      seen.push([...(Dexie.currentTransaction?.storeNames ?? [])]);
      return outgoing(limit);
    };
    await store.repos.tasks.create({ title: 'Т' });
    await sync(store);
    expect(seen[0]).toEqual(expect.arrayContaining(['syncState', 'outbox']));
  });

  it('A → B → A, пока страница в пути: старый курсор не пишется в очищенную базу', async () => {
    const { transport, sync } = pair();
    const [a, b] = [await open(), await open()];
    await a.repos.tasks.create({ title: 'первая' });
    await sync(a);
    await sync(b);
    await a.repos.tasks.create({ title: 'вторая' });
    await sync(a);
    const late: SyncTransport = {
      push: (items) => transport.push(items),
      async pull(after) {
        const page = await transport.pull(after);
        await linkAccount(b, { id: 'другая', email: '' }, 'replace');
        await linkAccount(b, { id: account, email: '' }, 'replace');
        return page;
      },
    };
    await expect(syncOnce(b, late, account)).rejects.toBeInstanceOf(AccountChangedError);
    expect([await b.db.tasks.count(), await readCursor(b)]).toEqual([0, 0]);
    await sync(b);
    expect(await b.db.tasks.count()).toBe(2);
  });

  it('A → B → A, пока идёт отправка: очередь новой привязки не подтверждается старым ответом', async () => {
    const { server, transport, sync } = pair();
    const store = await open();
    await store.repos.tasks.create({ title: 'Т' });
    const late: SyncTransport = {
      pull: (after) => transport.pull(after),
      async push(items) {
        const answers = await transport.push(items);
        await linkAccount(store, { id: 'другая', email: '' }, 'merge');
        await linkAccount(store, { id: account, email: '' }, 'merge');
        return answers;
      },
    };
    await expect(syncOnce(store, late, account)).rejects.toBeInstanceOf(AccountChangedError);
    expect(await store.outbox.count()).toBe(1);
    await sync(store);
    expect([await store.outbox.count(), server.dump(account).length]).toEqual([0, 1]);
  });

  it('запись от версии новее ждёт обновления, местная правка не отправляется и не зацикливается', async () => {
    const { transport, sync } = pair();
    const [a, b] = [await open(), await open()];
    const note = await a.repos.notes.create({ title: 'Общая' });
    await sync(a);
    await sync(b);
    clock += 10;
    await transport.push([
      { table: 'notes', record: { ...note, color: 'ультрафиолет', updatedAt: clock, deviceId: 'я', base: { updatedAt: note.updatedAt, deviceId: note.deviceId } } },
      { table: 'moods', record: { id: note.id, updatedAt: 1, deviceId: 'я' } },
    ]);
    await b.repos.notes.update(note.id, { title: 'Моя' });
    await sync(b);
    expect(await readQueue(b)).toEqual({ waiting: 0, rejected: 0, rejectedWhy: null, outdated: 2 });
    expect(await b.outbox.count()).toBe(1);
  });

  it('удалённая навсегда заметка стёрта на сервере и на другом устройстве', async () => {
    const { server, sync } = pair();
    const [a, b] = [await open(), await open()];
    const note = await a.repos.notes.create({ title: 'Секрет', content: doc('секрет'), plainText: 'секрет' });
    await sync(a);
    await sync(b);
    clock += 10;
    await a.repos.notes.softDelete(note.id);
    await sync(a);
    await sync(b);
    expect(JSON.stringify(server.dump(account))).not.toMatch(/секрет/i);
    expect(await b.repos.notes.list()).toEqual([]);
    for (const store of [a, b]) await store.eraseDeletedNotes();
    clock += 2 * 60 * 60 * 1_000;
    for (const store of [a, b]) {
      await store.eraseDeletedNotes();
      expect(JSON.stringify(await store.db.notes.toArray())).not.toMatch(/секрет/i);
      await sync(store);
    }
    expect(await a.db.notes.toArray()).toEqual(await b.db.notes.toArray());
  });
});

describe('смена учётной записи', () => {
  it('«заменить» убирает здешнее, «объединить» отправляет всё в новую', async () => {
    const server = new MemoryServer();
    const [a, b] = [await open(), await open()];
    for (const store of [a, b]) {
      await store.repos.tasks.create({ title: 'прежняя' });
      await syncOnce(store, server.connect(account), account);
    }
    await linkAccount(a, { id: 'новая', email: '' }, 'replace');
    await syncOnce(a, server.connect('новая'), 'новая');
    expect(await a.db.tasks.count()).toBe(0);
    expect(server.dump('новая')).toEqual([]);

    await linkAccount(b, { id: 'новая', email: '' }, 'merge');
    await syncOnce(b, server.connect('новая'), 'новая');
    expect(server.dump('новая')).toHaveLength(await b.db.tasks.count());
    expect(server.dump(account)).toHaveLength(2);
  });
});

/**
 * Случайная работа трёх устройств с разными часами. Обрывы: запрос не дошёл, ответ потерялся, запрос пришёл дважды,
 * приложение закрыли посреди записи. Проверяется, что устройства сошлись, а каждый набранный кусок текста жив,
 * если его не удалил тот, кто его видел.
 */
async function shake(seed: number, connect: () => SyncTransport, steps: number) {
  const { chance, pick } = createRandom(seed);
  const devices = [await open(), await open(40), await open(-3_000)];
  let calm = false;
  const trouble = () => !calm && chance(0.12);
  const sync = async (store: DataStore) => {
    try {
      await syncOnce(crashing(store, trouble), flaky(connect(), trouble), account);
    } catch (error) {
      if (!(error instanceof SyncError || error instanceof Crash)) throw error;
    }
  };
  const written = new Set<string>();
  const removed = new Set<string>();
  const words = (note: Note) => textOf(note).split(' ').filter(Boolean);

  for (let step = 0; step < steps; step++) {
    clock += pick(4);
    const store = devices[pick(3)] as DataStore;
    const notes = await store.repos.notes.list({ sort: (x, y) => x.id.localeCompare(y.id) });
    const note = notes[pick(notes.length || 1)];
    const word = `${seed}.${step}`;
    const action = pick(20);
    if (action < 9) await sync(store);
    else if (!note || action < 11) {
      written.add(word);
      await store.repos.notes.create({ title: word, content: doc(word) });
    } else if (action < 17) {
      written.add(word);
      await store.repos.notes.update(note.id, { content: doc(`${textOf(note)} ${word}`) });
    } else if (action < 18) {
      for (const item of words(note)) removed.add(item);
      await store.repos.notes.softDelete(note.id);
    } else {
      const tasks = await store.repos.tasks.list({ sort: (x, y) => x.id.localeCompare(y.id) });
      const task = tasks[pick(tasks.length || 1)];
      if (!task || chance(0.4)) await store.repos.tasks.create({ title: word });
      else if (chance(0.3)) await store.repos.tasks.softDelete(task.id);
      else await store.repos.tasks.update(task.id, { title: word });
    }
  }
  calm = true;
  for (let round = 0; round < 3; round++) for (const store of devices) await sync(store);

  const states = await Promise.all(devices.map(snapshot));
  expect(states[1], `зерно ${seed}`).toEqual(states[0]);
  expect(states[2], `зерно ${seed}`).toEqual(states[0]);
  expect(await Promise.all(devices.map(({ outbox }) => outbox.count()))).toEqual([0, 0, 0]);
  const notes = await (devices[0] as DataStore).repos.notes.list();
  const alive = new Set(notes.flatMap(words));
  expect([...written].filter((word) => !alive.has(word) && !removed.has(word)), `зерно ${seed}: потерян текст`).toEqual([]);
  const texts = notes.map(textOf);
  expect(new Set(texts).size, `зерно ${seed}: одинаковые копии`).toBe(texts.length);
}

/** Правят по очереди и видят правки друг друга: спорить не о чем, какой бы плохой ни была сеть. */
async function takeTurns(seed: number, connect: () => SyncTransport) {
  const { chance, pick } = createRandom(seed);
  const devices = [await open(), await open(500), await open(-500)];
  const untilDone = async (store: DataStore) => {
    for (;;) {
      try {
        await syncOnce(crashing(store, () => chance(0.2)), flaky(connect(), () => chance(0.2)), account);
        return;
      } catch (error) {
        if (!(error instanceof SyncError || error instanceof Crash)) throw error;
      }
    }
  };
  const note = await (devices[0] as DataStore).repos.notes.create({ title: 'Н', content: doc('0') });
  await untilDone(devices[0] as DataStore);
  let expected = '0';
  for (let step = 1; step <= 12; step++) {
    clock += pick(3);
    const store = devices[pick(3)] as DataStore;
    await untilDone(store);
    expected += ` ${step}`;
    await store.repos.notes.update(note.id, { content: doc(expected) });
    await untilDone(store);
  }
  for (const store of devices) {
    await untilDone(store);
    expect((await store.repos.notes.list()).map(textOf), `зерно ${seed}`).toEqual([expected]);
  }
}

/** Длинный прогон: `SYNC_SEEDS=500 npx vitest run src/sync/engine.test.ts`. */
const seeds = Number(process.env.SYNC_SEEDS ?? 12);

describe('случайная работа', () => {
  it(`устройства сходятся, текст не теряется, зёрен: ${seeds}`, async () => {
    for (let seed = 1; seed <= seeds; seed++) {
      const server = new MemoryServer();
      await shake(seed, () => server.connect(account), 60);
      await close();
    }
  }, 60_000 + seeds * 3_000);

  it('правки по очереди не создают копий ни при каких обрывах', async () => {
    for (let seed = 1; seed <= seeds; seed++) {
      const server = new MemoryServer();
      await takeTurns(seed, () => server.connect(account));
      await close();
    }
  }, 60_000 + seeds * 3_000);

  describe('на PostgreSQL', () => {
    let sql: Awaited<ReturnType<typeof createSqlServer>>;
    beforeAll(async () => {
      sql = await createSqlServer();
    }, 60_000);
    afterAll(() => sql.db.close());

    it('то же самое', async () => {
      for (let seed = 1; seed <= Math.max(2, Math.floor(seeds / 6)); seed++) {
        await shake(seed, () => sql.connect(`shake-${seed}`), 40);
        await takeTurns(seed, () => sql.connect(`turns-${seed}`));
        await close();
      }
    }, 60_000 + seeds * 3_000);
  });
});
