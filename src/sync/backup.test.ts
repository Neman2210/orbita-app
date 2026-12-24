import { afterEach, expect, it } from 'vitest';
import type { DataStore } from '@/data/store';
import { createBackup, importBackup, previewBackup, readBackup, type Backup } from './backup';
import { syncOnce } from './engine';
import { createClient } from './testing/clients';
import { MemoryServer } from './testing/memoryServer';

let clock = 1_000;
const opened: DataStore[] = [];
const open = async () => {
  const store = await createClient(() => clock);
  opened.push(store);
  return store;
};
afterEach(async () => {
  clock = 1_000;
  await Promise.all(opened.splice(0).map(({ db }) => db.delete()));
});

const read = (text: string): Backup => {
  const result = readBackup(text);
  if (!result.ok) throw new Error(result.message);
  return result.backup;
};
const all = async (store: DataStore) => ({ notes: await store.db.notes.toArray(), tasks: await store.db.tasks.toArray() });

it('копия переносит всё на пустое устройство, а оттуда на сервер', async () => {
  const [a, b] = [await open(), await open()];
  const note = await a.repos.notes.create({ title: 'А', content: { type: 'doc' } });
  await a.repos.tasks.create({ title: 'Т' });
  await a.applyRemote('notes', [{ ...note, updatedAt: 2_000, mood: 'бодро' }]);
  const backup = read(await createBackup(a, '1.0.0'));
  expect(await previewBackup(b, backup)).toMatchObject([{ table: 'notes', added: 1 }, { table: 'tasks', added: 1 }]);
  await importBackup(b, backup, { reviveDeleted: false });
  expect(await all(b)).toEqual(await all(a));

  const server = new MemoryServer();
  await syncOnce(b, server.connect('общая'), 'общая');
  expect(server.dump('общая')).toHaveLength(2);
  expect(server.dump('общая')).toContainEqual(expect.objectContaining({ mood: 'бодро' }));
});

it('местных таблиц, входа и текста удалённых навсегда заметок в файле нет', async () => {
  const store = await open();
  const note = await store.repos.notes.create({ title: 'Тайна', plainText: 'тайна' });
  await store.repos.notes.softDelete(note.id);
  await store.db.campusCache.put({ key: 'grades', fetchedAt: 1, data: 'оценки' });
  await store.db.deviceSettings.put({ key: 'sync.project', value: { url: 'адрес', key: 'ключ' } });
  const text = await createBackup(store, '1.0.0');
  expect(text).not.toMatch(/тайна|оценки|адрес|ключ|campusCache|outbox|syncState|deviceSettings/i);
  expect(read(text).records).toMatchObject([{ record: { id: note.id, deletedAt: 1_000 } }]);
});

it('более новые правки и удаления остаются, старое обновляется, повторный импорт ничего не меняет', async () => {
  const [a, b] = [await open(), await open()];
  const notes = await Promise.all(['правка здесь', 'правка в копии', 'удалена здесь'].map((title) => a.repos.notes.create({ title })));
  const [newerHere, newerThere, deleted] = notes.map(({ id }) => id) as [string, string, string];
  await b.repos.notes.applyRemote(notes);
  clock = 2_000;
  await a.repos.notes.update(newerThere, { title: 'из копии' });
  const backup = read(await createBackup(a, '1.0.0'));
  clock = 3_000;
  await b.repos.notes.update(newerHere, { title: 'здешняя' });
  await b.repos.notes.softDelete(deleted);

  expect(await previewBackup(b, backup)).toMatchObject([{ table: 'notes', added: 0, updated: 1, kept: 1, deleted: 1 }]);
  await importBackup(b, backup, { reviveDeleted: false });
  const titles = async () => (await b.repos.notes.list()).map(({ title }) => title).sort();
  expect(await titles()).toEqual(['здешняя', 'из копии']);
  const [state, queue] = [await all(b), await b.db.outbox.toArray()];
  await importBackup(b, backup, { reviveDeleted: false });
  expect([await all(b), await b.db.outbox.toArray()]).toEqual([state, queue]);

  clock = 4_000;
  await importBackup(b, backup, { reviveDeleted: true });
  expect(await titles()).toEqual(['здешняя', 'из копии', 'удалена здесь']);
  expect(await b.repos.notes.get(deleted)).toMatchObject({ updatedAt: 4_000, deletedAt: null });
});

it('неотправленный текст, который копия перекрыла, остаётся рядом', async () => {
  const [a, b] = [await open(), await open()];
  const note = await a.repos.notes.create({ title: 'Н', plainText: '0', content: '0' });
  await b.repos.notes.applyRemote([note]);
  clock = 2_000;
  await b.repos.notes.update(note.id, { content: 'здесь' });
  clock = 3_000;
  await a.repos.notes.update(note.id, { content: 'в копии' });
  await importBackup(b, read(await createBackup(a, '1')), { reviveDeleted: false });
  expect((await b.repos.notes.list()).map(({ content }) => content).sort()).toEqual(['в копии', 'здесь']);
});

it('старая копия своего устройства, а на сервере уже новее: лишних заметок нет', async () => {
  const server = new MemoryServer();
  const sync = (store: DataStore) => syncOnce(store, server.connect('общая'), 'общая');
  const [a, b] = [await open(), await open()];
  const note = await a.repos.notes.create({ title: 'Н', content: '1' });
  const text = await createBackup(a, '1');
  clock = 2_000;
  await a.repos.notes.update(note.id, { content: '2' });
  await sync(a);
  await importBackup(b, read(text), { reviveDeleted: false });
  await sync(b);
  expect((await b.repos.notes.list()).map(({ content }) => content)).toEqual(['2']);
});

it('чужой, повреждённый и слишком новый файл отклоняются, негодные записи только считаются', async () => {
  for (const text of ['', '{', '[]', '{"format":"другое","version":1}', '{"format":"orbita-backup","version":1}']) {
    expect(readBackup(text), text).toMatchObject({ ok: false });
  }
  const message = expect.stringContaining('Обнови приложение') as string;
  expect(readBackup('{"format":"orbita-backup","version":2,"иное":1}')).toMatchObject({ ok: false, message });

  const store = await open();
  const good = await store.repos.tasks.create({ title: 'Т' });
  const file = JSON.parse(await createBackup(store, '1')) as { tables: Record<string, unknown[]> };
  file.tables.tasks = [good, good, { ...good, date: 'завтра' }, null];
  file.tables.moods = [{ id: good.id }];
  expect(read(JSON.stringify(file))).toMatchObject({ unknown: 4, records: [{ table: 'tasks' }] });
});

it('неправдоподобное время: понятный отказ, ничего не восстанавливается', async () => {
  const store = await open();
  const note = await store.repos.notes.create({ title: 'Н' });
  const text = await createBackup(store, '1');
  const file = (change: object, createdAt?: number) => {
    const copy = JSON.parse(text) as { createdAt: number; tables: { notes: object[] } };
    copy.createdAt = createdAt ?? copy.createdAt;
    copy.tables.notes = [{ ...note, ...change }];
    return JSON.stringify(copy);
  };
  const message = expect.stringContaining('позже 2100 года') as string;
  const bad = [
    file({}, 9e15),
    ...['createdAt', 'updatedAt', 'deletedAt', 'trashedAt'].map((field) => file({ [field]: Number.MAX_SAFE_INTEGER })),
  ];
  for (const item of bad) expect(readBackup(item)).toEqual({ ok: false, message });
});

it('часы другого устройства впереди: копия проходит, и заметку потом можно править', async () => {
  const [a, b] = [await open(), await open()];
  // Часы ушли на три года вперёд.
  clock = Date.UTC(2029, 11, 24);
  const note = await a.repos.notes.create({ title: 'Из будущего' });
  const backup = read(await createBackup(a, '1', clock));
  clock = 1_000;
  await importBackup(b, backup, { reviveDeleted: false });
  expect(await b.repos.notes.update(note.id, { title: 'Правка' })).toMatchObject({ updatedAt: note.updatedAt + 1 });
});
