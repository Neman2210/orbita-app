import { readdirSync, readFileSync } from 'node:fs';
import { PGlite, type Transaction } from '@electric-sql/pglite';
import { deriveId } from '@/data/ids';
import { SyncError, type PullPage, type PushAnswer, type SyncTransport } from '../protocol';

/** То, что в Supabase есть до наших миграций. */
const supabase = `
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth; grant usage on schema auth, public to anon, authenticated, service_role;
  create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
`;

/** Настоящий PostgreSQL с миграциями из supabase/migrations. Запросы идут с ролью и id, как через Supabase. */
export async function createSqlServer() {
  const db = await PGlite.create();
  await db.exec(supabase);
  const folder = 'supabase/migrations';
  const migrate = async () => {
    for (const file of readdirSync(folder).sort()) await db.exec(readFileSync(`${folder}/${file}`, 'utf8'));
  };
  await migrate();

  const userId = (name: string) => deriveId('user', name);
  const as = async <T>(user: string | null, run: (tx: Transaction) => Promise<T>): Promise<T> => {
    if (user !== null) await db.query('insert into auth.users values ($1) on conflict do nothing', [userId(user)]);
    return db.transaction(async (tx) => {
      await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [user === null ? '' : userId(user)]);
      await tx.exec(`set local role ${user === null ? 'anon' : 'authenticated'}`);
      return run(tx);
    });
  };

  const call = async <T>(user: string | null, sql: string, value: string | number): Promise<T> => {
    try {
      const { rows } = await as(user, (tx) => tx.query<{ result: string }>(`select (${sql})::text as result`, [value]));
      return JSON.parse(rows[0]?.result ?? 'null') as T;
    } catch (error) {
      throw new SyncError((error as { code?: string }).code === '42501' ? 'expired' : 'server');
    }
  };

  const connect = (user: string | null): SyncTransport => ({
    push: (items) => call<PushAnswer[]>(user, 'public.orbita_push($1)', JSON.stringify(items)),
    pull: (after) => call<PullPage>(user, 'public.orbita_pull($1)', after),
  });

  return { db, connect, as, userId, migrate };
}
