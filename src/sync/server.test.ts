import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MemoryServer } from './testing/memoryServer';
import { testContract } from './testing/contract';
import { createSqlServer } from './testing/sqlServer';

const memory = new MemoryServer();
testContract('в памяти', () => memory);

let sql: Awaited<ReturnType<typeof createSqlServer>>;
beforeAll(async () => {
  sql = await createSqlServer();
}, 60_000);
afterAll(() => sql.db.close());

testContract('PostgreSQL', () => sql);

describe('доступ в PostgreSQL', () => {
  const id = '00000000-0000-4000-8000-000000000001';
  const tables = ['orbita_records', 'orbita_versions', 'orbita_cursors'];
  const record = (deviceId: string) => ({ id, updatedAt: 5, deviceId, title: 'секрет' });

  beforeAll(async () => {
    await sql.connect('хозяйка').push([{ table: 'notes', record: record('a') }]);
  });

  it('чужой человек не читает, не меняет и не подделывает чужие строки в обход функций', async () => {
    const owner = sql.userId('хозяйка');
    for (const table of tables) {
      const { rows } = await sql.as('чужой', (tx) => tx.query(`select * from public.${table} where user_id = $1`, [owner]));
      expect(rows, table).toEqual([]);
    }
    const changed = await sql.as('чужой', (tx) => tx.query(`update public.orbita_records set record = '{}' where user_id = $1`, [owner]));
    expect(changed.affectedRows).toBe(0);
    await expect(
      sql.as('чужой', (tx) => tx.query('insert into public.orbita_versions values ($1, $2, $3, 9, $4)', [owner, 'notes', id, 'b'])),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(
      sql.as('чужой', (tx) =>
        tx.query(`insert into public.orbita_records values ($1, 'goals', $2, 1, 'b', 99, '{}')`, [owner, id]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(sql.as('чужой', (tx) => tx.query('delete from public.orbita_records'))).rejects.toMatchObject({ code: '42501' });
    // Своей строку чужого человека тоже не сделать.
    await sql.connect('чужой').push([{ table: 'notes', record: record('z') }]);
    await expect(
      sql.as('чужой', (tx) => tx.query('update public.orbita_records set user_id = $1', [owner])),
    ).rejects.toMatchObject({ code: '42501' });
    expect((await sql.connect('хозяйка').pull(0)).items).toEqual([{ table: 'notes', record: record('a') }]);
  });

  it('без входа закрыто всё, и таблицы, и функции', async () => {
    for (const table of tables) {
      await expect(sql.as(null, (tx) => tx.query(`select * from public.${table}`)), table).rejects.toMatchObject({ code: '42501' });
    }
    for (const call of [`public.orbita_push('[]')`, 'public.orbita_pull(0)']) {
      await expect(sql.as(null, (tx) => tx.query(`select ${call}`)), call).rejects.toMatchObject({ code: '42501' });
    }
  });

  it('повторное выполнение миграции не трогает данные', async () => {
    await sql.migrate();
    expect((await sql.connect('хозяйка').pull(0)).items).toHaveLength(1);
  });

  it('удаление учётной записи удаляет её данные', async () => {
    await sql.connect('уходит').push([{ table: 'notes', record: record('a') }]);
    await sql.db.query('delete from auth.users where id = $1', [sql.userId('уходит')]);
    for (const table of tables) {
      const { rows } = await sql.db.query(`select 1 from public.${table} where user_id = $1`, [sql.userId('уходит')]);
      expect(rows, table).toEqual([]);
    }
  });
});
