import { afterEach, expect, it } from 'vitest';
import { createDatabase } from './db';
import { eraseDelay } from './erase';
import { newId } from './ids';
import { RecordDeletedError } from './repository';
import { createDataStore, type DataStore } from './store';

let clock = 1_000;
const opened: DataStore[] = [];
const open = () => {
  const store = createDataStore({ db: createDatabase(`erase-${newId()}`), now: () => clock });
  opened.push(store);
  return store;
};
afterEach(async () => {
  clock = 1_000;
  await Promise.all(opened.splice(0).map(({ db }) => db.delete()));
});

const text = { title: 'Секрет', content: { type: 'doc' }, plainText: 'секрет' };
const blank = { title: '', content: null, plainText: '' };

/** Заметка известна обоим устройствам, первое удалило её навсегда. */
async function deletedOnA() {
  const [a, b] = [open(), open()];
  const note = await a.repos.notes.create(text);
  await b.repos.notes.applyRemote([note]);
  clock = 2_000;
  await a.repos.notes.softDelete(note.id);
  const [sent] = await a.outbox.outgoing();
  return { a, b, id: note.id, tombstone: sent?.record };
}

it('на сервер уходит удаление без текста, а здесь его ещё можно отменить', async () => {
  const { a, id, tombstone } = await deletedOnA();
  expect(tombstone).toMatchObject({ ...blank, id, deletedAt: 2_000 });
  expect(await a.repos.notes.restore(id)).toMatchObject({ ...text, deletedAt: null });
  expect((await a.outbox.outgoing())[0]?.record).toMatchObject(text);
});

it('через час текст стёрт, версия прежняя, отправлять нечего', async () => {
  const { a, id, tombstone } = await deletedOnA();
  await a.outbox.ack(`notes:${id}`, tombstone ?? { updatedAt: 0, deviceId: '' });
  clock += eraseDelay - 1;
  await a.eraseDeletedNotes();
  expect(await a.repos.notes.get(id)).toMatchObject(text);
  clock += 1;
  await a.eraseDeletedNotes();
  expect(await a.repos.notes.get(id)).toMatchObject({ ...blank, updatedAt: tombstone?.updatedAt });
  expect(await a.outbox.count()).toBe(0);
  expect(await a.db.syncState.count()).toBe(0);
});

it('чужое удаление не отбирает текст у открытой заметки, час идёт с его прихода', async () => {
  const { b, id, tombstone } = await deletedOnA();
  clock += 10 * eraseDelay;
  await b.repos.notes.applyRemote([tombstone]);
  await b.eraseDeletedNotes();
  await expect(b.repos.notes.update(id, { title: 'Ещё' })).rejects.toBeInstanceOf(RecordDeletedError);
  expect(await b.repos.notes.restore(id)).toMatchObject(text);

  await b.repos.notes.softDelete(id);
  clock += eraseDelay;
  await b.eraseDeletedNotes();
  expect(await b.repos.notes.get(id)).toMatchObject(blank);
});

it('живые заметки и удалённое в других таблицах не меняются', async () => {
  const store = open();
  const note = await store.repos.notes.create(text);
  const task = await store.repos.tasks.create({ title: 'Дело' });
  await store.repos.tasks.softDelete(task.id);
  clock += 2 * eraseDelay;
  await store.eraseDeletedNotes();
  expect(await store.repos.notes.get(note.id)).toMatchObject(text);
  expect(await store.repos.tasks.get(task.id)).toMatchObject({ title: 'Дело' });
});
