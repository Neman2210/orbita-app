import Dexie from 'dexie';
import { expect, it } from 'vitest';
import { createDatabase } from './db';
import { contestMarkId, newId } from './ids';

it('база первой версии открывается, отметки конкурсов получают новые поля и не считаются изменёнными', async () => {
  const name = `upgrade-${newId()}`;
  const id = contestMarkId('событие');
  const mark = {
    id,
    createdAt: 1,
    updatedAt: 2,
    deletedAt: null,
    deviceId: 'a',
    eventKey: 'событие',
    status: 'saved',
    note: 'моё',
    title: 'Событие',
    url: 'https://a.example/',
    deadline: '2026-12-28',
    source: 'Devpost',
    future: { x: 1 },
  };

  const old = new Dexie(name);
  old.version(1).stores({ contestMarks: 'id, updatedAt', outbox: 'key, table, queuedAt' });
  await old.table('contestMarks').add(mark);
  old.close();

  const db = createDatabase(name);
  expect(await db.contestMarks.get(id)).toEqual({ ...mark, start: null, aliases: [] });
  expect(await db.outbox.count()).toBe(0);
  db.close();
});
