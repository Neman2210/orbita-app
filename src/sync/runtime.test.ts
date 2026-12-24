import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createDatabase } from '@/data/db';
import { newId } from '@/data/ids';
import { createDataStore, type DataStore } from '@/data/store';
import type { Connection } from './connection';
import type { Project } from './project';
import { SyncError, type SyncProblem } from './protocol';
import { createRuntime } from './runtime';
import { linkAccount, readAccount, readLastRun } from './state';
import { MemoryServer } from './testing/memoryServer';

const project: Project = { url: 'https://demo.supabase.co', key: 'sb_publishable_a' };
let store: DataStore;
beforeEach(() => {
  store = createDataStore({ db: createDatabase(`runtime-${newId()}`) });
});
afterEach(async () => {
  vi.restoreAllMocks();
  await store.db.delete();
});

/** `server` и `world.saved` общие у двух окон, если передать те же. */
function setup(server = new MemoryServer()) {
  const world = {
    problem: null as SyncProblem | null,
    saved: null as string | null,
    pulls: 0,
    /** Пока не выполнено, сервер не отвечает на приём. */
    gate: Promise.resolve(),
  };
  const connect = (_project: Project, isKept: boolean): Promise<Connection> => {
    let email = '';
    const transport = () => server.connect(email || world.saved);
    const guard = () => {
      if (world.problem) throw new SyncError(world.problem);
    };
    return Promise.resolve({
      transport: {
        push: async (items) => (guard(), transport().push(items)),
        pull: async (after) => (guard(), world.pulls++, await world.gate, transport().pull(after)),
      },
      isPersistent: () => Promise.resolve(true),
      restore: () => Promise.resolve(world.saved === null ? null : { accountId: world.saved, email: world.saved }),
      signIn: async (next, password) => {
        if (password !== 'верный') throw new SyncError('credentials');
        await Promise.resolve();
        email = next;
        return { accountId: next, email: next };
      },
      keep: () => Promise.resolve(void ((isKept = true), (world.saved = email))),
      // Как `vault.clear`: сохранённое стирает только тот, кто его сохранял.
      signOut: () => Promise.resolve(void (isKept && (world.saved = null), (email = ''))),
    });
  };
  const runtime = createRuntime({ store, connect, loadProject: () => Promise.resolve(project), saveProject: () => Promise.resolve() });
  return { server, world, runtime };
}
const pause = (time: number) => new Promise((resolve) => setTimeout(resolve, time));
const done = (at = 0) => vi.waitFor(async () => expect((await readLastRun(store)).at).toBeGreaterThan(at), { timeout: 5_000 });

it('вход, правка с задержкой, выход: данные остаются, отправка прекращается', async () => {
  const { runtime, server } = setup();
  await store.repos.tasks.create({ title: 'до входа' });
  expect(await runtime.signIn(project, 'я', 'нет')).toEqual({ kind: 'failed', problem: 'credentials' });
  expect(await readAccount(store)).toBeNull();
  expect(await runtime.signIn(project, 'я', 'верный')).toEqual({ kind: 'done' });
  await done();
  expect(server.dump('я')).toHaveLength(1);
  await store.repos.tasks.create({ title: 'после' });
  await vi.waitFor(() => expect(server.dump('я')).toHaveLength(2), { timeout: 8_000 });
  await runtime.signOut();
  await store.repos.tasks.create({ title: 'без входа' });
  await runtime.syncNow();
  expect(server.dump('я')).toHaveLength(2);
  expect(await store.db.tasks.count()).toBe(3);
}, 20_000);

it('другая учётная запись: до ответа владельца ничего не меняется', async () => {
  const { runtime, server, world } = setup();
  await linkAccount(store, { id: 'прежняя', email: 'прежняя' }, 'keep');
  await store.repos.tasks.create({ title: 'здешняя' });
  const ask = async () => {
    const result = await runtime.signIn(project, 'новая', 'верный');
    if (result.kind !== 'question') throw new Error('Вопрос не задан');
    return result;
  };
  const refused = await ask();
  expect(refused.previous.id).toBe('прежняя');
  await refused.answer(null);
  expect([await readAccount(store), await store.db.tasks.count(), world.saved]).toMatchObject([{ id: 'прежняя', email: 'прежняя' }, 1, null]);
  expect(server.dump('новая')).toEqual([]);

  await (await ask()).answer('replace');
  await done();
  expect([await store.db.tasks.count(), server.dump('новая').length]).toEqual([0, 0]);
  await runtime.signOut();
}, 20_000);

it('нет сети: пауза, статус и повтор, когда сеть вернулась', async () => {
  const { runtime, world } = setup();
  await runtime.signIn(project, 'я', 'верный');
  await done();
  world.problem = 'offline';
  await runtime.syncNow();
  expect((await readLastRun(store)).problem).toBe('offline');
  const { at } = await readLastRun(store);
  world.problem = null;
  const before = world.pulls;
  await store.repos.tasks.create({ title: 'правка в паузе' });
  await pause(3_500);
  expect(world.pulls, 'правка не сокращает паузу').toBe(before);
  window.dispatchEvent(new Event('online'));
  await done(at ?? 0);
  expect((await readLastRun(store)).problem).toBeNull();
  expect(await store.outbox.count()).toBe(0);
  await runtime.signOut();
}, 20_000);

it('вход закончился: остановка до нового входа, после перезапуска вход продолжается', async () => {
  const { runtime, world } = setup();
  await runtime.signIn(project, 'я', 'верный');
  await done();
  const again = setup();
  again.world.saved = 'я';
  await again.runtime.start();
  expect(again.runtime.read().session).toBe('in');
  await again.runtime.signOut();

  world.problem = 'expired';
  await runtime.syncNow();
  expect(runtime.read().session).toBe('out');
  expect((await readLastRun(store)).problem).toBe('expired');
}, 20_000);

it('несколько окон синхронизируют по очереди', async () => {
  let chain = Promise.resolve();
  const request = vi.fn((_name: string, run: () => Promise<void>) => (chain = chain.then(run)));
  Object.defineProperty(navigator, 'locks', { value: { request }, configurable: true });
  let active = 0;
  let most = 0;
  const windows = [setup(), setup()];
  for (const { runtime, world } of windows) {
    world.saved = 'я';
    await linkAccount(store, { id: 'я', email: 'я' }, 'keep');
    runtime.subscribe(() => {
      active = windows.filter((item) => item.runtime.read().isRunning).length;
      most = Math.max(most, active);
    });
    await runtime.start();
  }
  await Promise.all(windows.map(({ runtime }) => runtime.syncNow()));
  expect(most).toBe(1);
  expect(request.mock.calls.every(([name]) => name === 'orbita.sync')).toBe(true);
  await Promise.all(windows.map(({ runtime }) => runtime.signOut()));
  Reflect.deleteProperty(navigator, 'locks');
}, 20_000);

/** Два окна на одной базе, у каждого своя сессия: первое вошло как `one`, второе как `two`. */
async function twoWindows(mode: 'merge' | 'replace') {
  const first = setup();
  const second = setup(first.server);
  await first.runtime.signIn(project, 'one', 'верный');
  await done();
  const question = await second.runtime.signIn(project, 'two', 'верный');
  if (question.kind !== 'question') throw new Error('Вопрос не задан');
  await question.answer(mode);
  // Первый проход второго окна закончен: следующую запись первым возьмёт тот, кто спросит раньше.
  await done();
  return { first, second, server: first.server };
}

it.each(['merge', 'replace'] as const)(
  'другое окно сменило запись (%s): это отключается сразу и ничего не отправляет',
  async (mode) => {
    const { first, second, server } = await twoWindows(mode);
    await store.repos.tasks.create({ title: 'после смены' });
    // Кнопка «Синхронизировать» сразу после смены, до того как окно о ней узнало.
    await first.runtime.syncNow();
    expect(server.dump('one')).toEqual([]);
    await vi.waitFor(() => expect(first.runtime.read().session).toBe('out'), { timeout: 1_000 });
    await vi.waitFor(() => expect(server.dump('two')).toHaveLength(1), { timeout: 8_000 });
    expect(server.dump('one')).toEqual([]);
    expect(second.runtime.read()).toMatchObject({ session: 'in', email: 'two' });
    await second.runtime.signOut();
  },
  20_000,
);

it('смена записи видна окну, даже когда отправлять нечего', async () => {
  const { first, second } = await twoWindows('replace');
  await vi.waitFor(() => expect(first.runtime.read().session).toBe('out'), { timeout: 1_000 });
  await second.runtime.signOut();
}, 20_000);

it('выход во время медленного прохода и новый вход: новая сессия остаётся', async () => {
  const { runtime, world, server } = setup();
  await runtime.signIn(project, 'я', 'верный');
  await done();
  let release = () => undefined as void;
  world.gate = new Promise((resolve) => (release = resolve));
  const pulls = world.pulls;
  const slow = runtime.syncNow();
  await vi.waitFor(() => expect(world.pulls).toBe(pulls + 1));
  const out = runtime.signOut();
  const again = runtime.signIn(project, 'я', 'верный');
  await pause(200);
  await store.repos.tasks.create({ title: 'после выхода' });
  release();
  await Promise.all([slow, out, again]);
  expect(world.saved).toBe('я');
  expect(runtime.read().session).toBe('in');
  await vi.waitFor(() => expect(server.dump('я')).toHaveLength(1), { timeout: 8_000 });
  await runtime.signOut();
  expect(world.saved).toBeNull();
}, 20_000);

it('после выхода начатый проход не делает новых запросов', async () => {
  const { runtime, world, server } = setup();
  await runtime.signIn(project, 'я', 'верный');
  await done();
  let release = () => undefined as void;
  world.gate = new Promise((resolve) => (release = resolve));
  const pulls = world.pulls;
  const slow = runtime.syncNow();
  await vi.waitFor(() => expect(world.pulls).toBe(pulls + 1));
  await store.repos.tasks.create({ title: 'не успела' });
  const out = runtime.signOut();
  release();
  await Promise.all([slow, out]);
  expect(server.dump('я')).toEqual([]);
  expect(await store.outbox.count()).toBe(1);
}, 20_000);
