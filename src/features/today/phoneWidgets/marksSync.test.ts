import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deriveId, repos, store, taskOccurrenceId, type Task } from '@/data';
import type { DataStore } from '@/data/store';
import { addDays, toIsoDate } from '@/lib/date';
import type { Connection } from '@/sync/connection';
import { syncOnce } from '@/sync/engine';
import { SyncError, type SyncProblem } from '@/sync/protocol';
import { createRuntime } from '@/sync/runtime';
import { createClient } from '@/sync/testing/clients';
import { MemoryServer } from '@/sync/testing/memoryServer';
import { linkAccount } from '@/sync/state';
import { startPublishing } from './publish';
import type { Snapshot } from './snapshot';

/**
 * Телефон и ПК с одним сервером. Порядок везде один: правка на ПК в T+10 и её отправка, галочка в виджете в T+15 при
 * закрытом приложении, телефон открыт в T+60 и о правке ещё не знает.
 */
const user = 'я';
const id = '00000000-0000-4000-8000-000000000001';
const today = toIsoDate(new Date());
const start = Date.now() - 60_000;
const [edited, pressedAt] = [start + 10_000, start + 15_000];
const wait = (time: number) => new Promise((done) => setTimeout(done, time));

let pc: DataStore;
let server: MemoryServer;
let stop = () => {};
let signOut = () => Promise.resolve();
let kept: Set<string>;
const world = { problem: null as SyncProblem | null, saved: user as string | null, gate: Promise.resolve() };
const snapshots: Snapshot[] = [];

const press = (done = true, at = pressedAt, day = today) => `${id}/${day}/${done ? 1 : 0}/${at}`;
const onPhone = () => repos.tasks.get(id);
const onServer = (record = id) => server.dump(user).find((item) => item.id === record);
const pushFromPc = () => syncOnce(pc, server.connect(user), user);

function connect(): Promise<Connection> {
  const guard = async () => {
    if (world.problem) throw new SyncError(world.problem);
    await world.gate;
  };
  const transport = server.connect(user);
  return Promise.resolve({
    transport: {
      push: async (items) => (await guard(), transport.push(items)),
      pull: async (after) => (await guard(), transport.pull(after)),
    },
    isPersistent: () => Promise.resolve(true),
    restore: () => Promise.resolve(world.saved === null ? null : { accountId: world.saved, email: '' }),
    signIn: () => Promise.reject(new SyncError('credentials')),
    keep: () => Promise.resolve(),
    signOut: () => Promise.resolve(),
  });
}

/** Открыть приложение на телефоне: запуск синхронизации и виджетов одновременно, как в registry. */
function openPhone(...marks: string[]) {
  kept = new Set(marks);
  const runtime = createRuntime({
    store, connect, loadProject: () => Promise.resolve({ url: 'https://demo.supabase.co', key: 'k' }), saveProject: () => Promise.resolve(),
  });
  signOut = () => runtime.signOut();
  stop = startPublishing(
    {
      publish: (snapshot, settled) => {
        snapshots.push(JSON.parse(snapshot) as Snapshot);
        settled.forEach((text) => kept.delete(text));
        return Promise.resolve({ ok: true });
      },
      marks: () => Promise.resolve([...kept]),
      showsNotes: () => Promise.resolve(false),
    },
    (signal) => runtime.whenFresh(signal),
    20,
  );
  void runtime.start();
  return runtime;
}
const allSettled = () => vi.waitFor(() => expect(kept.size).toBe(0), { timeout: 8_000 });
/** Отметка ушла на сервер обычным путём. */
const sent = (check: () => void) => vi.waitFor(check, { timeout: 8_000 });

beforeEach(async () => {
  server = new MemoryServer();
  Object.assign(world, { problem: null, saved: user, gate: Promise.resolve() });
  snapshots.length = 0;
  for (const table of ['tasks', 'taskOccurrences', 'outbox', 'syncState', 'quarantine'] as const) await store.db[table].clear();
  await linkAccount(store, { id: user, email: '' }, 'keep');
  pc = await createClient(() => edited, user);
});
afterEach(async () => {
  stop();
  await signOut();
  await pc.db.delete();
  vi.restoreAllMocks();
});

/** Дело есть на обоих устройствах и на сервере, на телефоне прежняя версия. */
async function share(fields: Partial<Task> = {}) {
  await repos.tasks.upsert(id, { title: 'Хлеб', date: today, ...fields }, start);
  await syncOnce(store, server.connect(user), user);
  await pushFromPc();
}

describe('правка на ПК раньше нажатия', () => {
  it('новое название, описание и день остаются, дело сделано на новом дне', async () => {
    await share();
    const date = addDays(today, 2);
    await pc.repos.tasks.update(id, { title: 'Хлеб и молоко', note: 'в угловом', date });
    await pushFromPc();
    openPhone(press());
    await allSettled();
    const expected = { title: 'Хлеб и молоко', note: 'в угловом', date, done: true, doneAt: pressedAt, updatedAt: pressedAt };
    expect(await onPhone()).toMatchObject(expected);
    await sent(() => expect(onServer()).toMatchObject(expected));
    await pushFromPc();
    expect(await pc.repos.tasks.get(id)).toMatchObject(expected);
  }, 20_000);

  it('удалённое не оживает', async () => {
    await share();
    await pc.repos.tasks.softDelete(id);
    await pushFromPc();
    openPhone(press());
    await allSettled();
    expect(await onPhone()).toMatchObject({ deletedAt: edited, done: false });
    expect(onServer()).toMatchObject({ deletedAt: edited });
    expect(await store.outbox.count()).toBe(0);
  }, 20_000);

  const daily = { date: addDays(today, -3), recurrence: { freq: 'daily', interval: 1, weekdays: [], until: null } } as const;

  it('убранный повтор остаётся убранным', async () => {
    await share({ ...daily, recurrence: { ...daily.recurrence, weekdays: [] } });
    const mark = taskOccurrenceId(id, today);
    await pc.repos.taskOccurrences.upsert(mark, { taskId: id, date: today, status: 'skipped' });
    await pushFromPc();
    openPhone(press());
    await allSettled();
    expect(await repos.taskOccurrences.get(mark)).toMatchObject({ status: 'skipped', updatedAt: edited });
    expect(onServer(mark)).toMatchObject({ status: 'skipped' });
  }, 20_000);

  it('повтор, перенесённый «только в этот раз», отмечается там, куда его перенесли', async () => {
    await share({ ...daily, recurrence: { ...daily.recurrence, weekdays: [] } });
    const moved = deriveId('task-detached', id, today);
    await pc.repos.taskOccurrences.upsert(taskOccurrenceId(id, today), { taskId: id, date: today, status: 'skipped' });
    await pc.repos.tasks.upsert(moved, { title: 'Хлеб', date: addDays(today, 1), seriesId: id });
    await pushFromPc();
    openPhone(press());
    await allSettled();
    expect(await repos.tasks.get(moved)).toMatchObject({ date: addDays(today, 1), done: true, doneAt: pressedAt });
    expect(await repos.taskOccurrences.get(taskOccurrenceId(id, today))).toMatchObject({ status: 'skipped' });
  }, 20_000);
});

it('правка на ПК позже нажатия побеждает', async () => {
  await share();
  await pc.repos.tasks.update(id, { title: 'Батон' });
  await pushFromPc();
  openPhone(press(true, edited - 1_000));
  await allSettled();
  expect(await onPhone()).toMatchObject({ title: 'Батон', done: false, updatedAt: edited });
}, 20_000);

it('пока сервер не ответил, отметка ждёт; приём, начатый до нажатия, не считается', async () => {
  await share();
  let release = () => {};
  world.gate = new Promise((done) => (release = done));
  const runtime = openPhone();
  await vi.waitFor(() => expect(runtime.read().isRunning).toBe(true));
  // Владелец вышел на экран «Домой», нажал и вернулся, а прежний проход ещё идёт.
  kept.add(press());
  document.dispatchEvent(new Event('visibilitychange'));
  await wait(100);
  expect((await onPhone())?.done).toBe(false);
  const pulls = vi.spyOn(server as unknown as { pull: () => unknown }, 'pull');
  release();
  await allSettled();
  // Первый приём из прежнего прохода, второй уже после возвращения.
  expect(pulls.mock.calls.length).toBeGreaterThanOrEqual(2);
  expect((await onPhone())?.done).toBe(true);
}, 20_000);

it('вернулся в открытое приложение: прошлой синхронизации мало, нужна новая', async () => {
  await share();
  const runtime = openPhone();
  await vi.waitFor(() => expect(snapshots).toHaveLength(1));
  await vi.waitFor(async () => expect((await store.db.syncState.get('lastRun'))?.value).toMatchObject({ problem: null }));
  await vi.waitFor(() => expect(runtime.read().isRunning).toBe(false));
  await pc.repos.tasks.update(id, { title: 'Хлеб и молоко' });
  await pushFromPc();
  kept.add(press());
  document.dispatchEvent(new Event('visibilitychange'));
  await allSettled();
  expect(await onPhone()).toMatchObject({ title: 'Хлеб и молоко', done: true });
}, 20_000);

it('нет сети: ничего не применяется и не теряется, даже после закрытия; сеть вернулась, и правка с ПК на месте', async () => {
  await share();
  await pc.repos.tasks.update(id, { title: 'Хлеб и молоко' });
  await pushFromPc();
  world.problem = 'offline';
  openPhone(press());
  await wait(300);
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
  document.dispatchEvent(new Event('visibilitychange'));
  await wait(100);
  Reflect.deleteProperty(document, 'visibilityState');
  expect([...kept]).toEqual([press()]);
  expect(await onPhone()).toMatchObject({ title: 'Хлеб', done: false, updatedAt: start });
  expect(await store.outbox.count()).toBe(0);
  stop();
  await signOut();

  openPhone(...kept);
  await wait(200);
  expect(kept.size).toBe(1);
  world.problem = null;
  window.dispatchEvent(new Event('online'));
  await allSettled();
  expect(await onPhone()).toMatchObject({ title: 'Хлеб и молоко', done: true });
}, 20_000);

it('нет сети, а дело тем временем поправили в самом приложении: отметка сразу уходит, правка остаётся', async () => {
  await share();
  world.problem = 'offline';
  openPhone(press());
  await wait(100);
  await repos.tasks.update(id, { title: 'Батон' });
  document.dispatchEvent(new Event('visibilitychange'));
  await allSettled();
  expect(await onPhone()).toMatchObject({ title: 'Батон', done: false });
  expect(snapshots.at(-1)?.tasks).toMatchObject([{ title: 'Батон' }]);
}, 20_000);

it('вход кончился по дороге: ждать больше нечего, отметка применяется', async () => {
  await share();
  world.problem = 'expired';
  const runtime = openPhone(press());
  await allSettled();
  expect(runtime.read().session).toBe('out');
  expect(await onPhone()).toMatchObject({ done: true, updatedAt: pressedAt });
}, 20_000);

it('владелец вышел или синхронизации нет: отметка применяется сразу', async () => {
  await share();
  world.saved = null;
  openPhone(press());
  await vi.waitFor(() => expect(kept.size).toBe(0), { timeout: 2_000 });
  expect((await onPhone())?.done).toBe(true);
  expect(snapshots.at(-1)?.tasks).toMatchObject([{ done: true }]);
}, 20_000);
