import { liveQuery } from 'dexie';
import type { Freshness } from '@/app/feature';
import type { DataStore } from '@/data/store';
import type { Connection, User } from './connection';
import { AccountChangedError, syncOnce } from './engine';
import type { Project } from './project';
import { SyncError, type SyncProblem, type SyncTransport } from './protocol';
import { linkAccount, readAccount, readLastRun, writeLastRun, type Account, type LinkMode } from './state';

export interface RuntimeOptions {
  store: DataStore;
  loadProject: () => Promise<Project | null>;
  saveProject: (project: Project) => Promise<void>;
  /** `isKept: true`: взять сохранённую сессию. */
  connect: (project: Project, isKept: boolean) => Promise<Connection>;
}

export interface RuntimeState {
  /** `starting`: ещё не известно, есть ли вход. */
  session: 'starting' | 'out' | 'in';
  isRunning: boolean;
  /** Вход переживёт перезапуск приложения. */
  isPersistent: boolean;
  /** Под кем вошло это окно. Запись в базе могли уже сменить из другого. */
  email: string;
}

export type SignInResult =
  | { kind: 'done' }
  | { kind: 'failed'; problem: SyncProblem }
  /** Данные устройства связаны с другой учётной записью. Ничего не изменено, пока владелец не ответит. */
  | { kind: 'question'; previous: Account; next: Account; answer: (mode: Exclude<LinkMode, 'keep'> | null) => Promise<void> };

const editDelay = 3_000;
const period = 5 * 60_000;
const firstRetry = 15_000;
const longestRetry = 10 * 60_000;
/** Без владельца не пройдёт: ждём кнопку или новый вход. */
const hopeless: ReadonlySet<SyncProblem> = new Set(['expired', 'setup', 'project', 'credentials']);

/** Окна приложения работают с одной базой: синхронизирует одно, остальные ждут очереди. */
const oneAtATime = (run: () => Promise<void>): Promise<void> =>
  'locks' in navigator ? navigator.locks.request('orbita.sync', run) : run();

const problemOf = (error: unknown): SyncProblem => {
  if (error instanceof SyncError) return error.problem;
  // Только имя: в тексте ошибки базы или схемы могут быть данные владельца.
  console.error('Синхронизация остановилась:', error instanceof Error ? error.name : 'неизвестная ошибка');
  return 'device';
};

export function createRuntime({ store, loadProject, saveProject, connect }: RuntimeOptions) {
  let state: RuntimeState = { session: 'starting', isRunning: false, isPersistent: false, email: '' };
  const listeners = new Set<() => void>();
  const setState = (change: Partial<RuntimeState>) => {
    state = { ...state, ...change };
    listeners.forEach((listener) => listener());
  };

  let connection: Connection | null = null;
  let accountId = '';
  let stopWatching: (() => void) | null = null;

  let timer: ReturnType<typeof setTimeout> | undefined;
  let timerAt = Infinity;
  let running: Promise<void> | null = null;
  /** Выход, который ещё идёт: в конце он стирает сессию, поэтому новый вход его ждёт. */
  let leaving: Promise<unknown> = Promise.resolve();
  let failures = 0;
  /** До этого времени само не запускается: пауза после ошибки. */
  let notBefore = 0;
  /** Номера проходов: последний начатый и последний удачный. */
  let begun = 0;
  let passed = 0;

  function schedule(delay: number): void {
    const at = Math.max(Date.now() + delay, notBefore);
    // Правки подряд не отодвигают уже назначенный запуск.
    if (!connection || timerAt <= at) return;
    clearTimeout(timer);
    timerAt = at;
    if (at === Infinity) return;
    timer = setTimeout(() => {
      timerAt = Infinity;
      void run();
    }, at - Date.now());
  }

  function run(): Promise<void> {
    return (running ??= cycle().finally(() => {
      running = null;
    }));
  }

  async function cycle(): Promise<void> {
    const current = connection;
    if (!current) return;
    await oneAtATime(async () => {
      if (connection !== current) return;
      setState({ isRunning: true });
      let problem: SyncProblem | null = null;
      // Окно отключили посреди прохода: новых запросов он не делает, вход ждёт только уже отправленный.
      const attached = <R>(send: () => Promise<R>) =>
        connection === current ? send() : Promise.reject(new AccountChangedError());
      const transport: SyncTransport = {
        push: (items) => attached(() => current.transport.push(items)),
        pull: (after) => attached(() => current.transport.pull(after)),
      };
      const pass = ++begun;
      try {
        await syncOnce(store, transport, accountId);
        passed = pass;
        failures = 0;
        notBefore = 0;
      } catch (error) {
        // Выход или другая учётная запись, возможно в другом окне: этому окну там делать нечего.
        if (error instanceof AccountChangedError || connection !== current) {
          if (connection === current) detach();
          return;
        }
        problem = problemOf(error);
        notBefore = hopeless.has(problem) ? Infinity : Date.now() + Math.min(longestRetry, firstRetry * 2 ** failures++);
        if (problem === 'expired') detach();
      } finally {
        setState({ isRunning: false });
      }
      const last = await readLastRun(store);
      await writeLastRun(store, { at: problem ? last.at : Date.now(), problem });
      // Пауза уже в `notBefore`. Без ошибки повтор нужен, только если за время прохода что-то дописали.
      if (problem) schedule(0);
      else if ((await store.outbox.outgoing(1)).length > 0) schedule(editDelay);
    });
  }

  function watch(): () => void {
    const onOnline = () => {
      if (notBefore === Infinity) return;
      failures = 0;
      notBefore = 0;
      schedule(0);
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') schedule(1_000);
    };
    // Приходит на каждое изменение очереди, в том числе из другого окна.
    const queue = liveQuery(() => store.outbox.count()).subscribe({
      next: (count) => {
        if (count > 0 && !running) schedule(editDelay);
      },
      error: () => undefined,
    });
    // Другое окно связало устройство с другой записью: этому отключаться, не дожидаясь прохода.
    const owner = liveQuery(() => readAccount(store)).subscribe({
      next: (account) => {
        if (account?.id !== accountId) detach();
      },
      error: () => undefined,
    });
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') schedule(0);
    }, period);
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      queue.unsubscribe();
      owner.unsubscribe();
      clearInterval(interval);
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }

  function detach(): void {
    stopWatching?.();
    stopWatching = null;
    connection = null;
    clearTimeout(timer);
    timerAt = Infinity;
    setState({ session: 'out' });
  }

  async function attach(next: Connection, user: User): Promise<void> {
    detach();
    connection = next;
    accountId = user.accountId;
    failures = 0;
    notBefore = 0;
    stopWatching = watch();
    const isPersistent = await next.isPersistent();
    // Пока спрашивали, окно уже могли отключить.
    if (connection !== next) return;
    setState({ session: 'in', isPersistent, email: user.email });
    schedule(0);
  }

  return {
    read: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },

    /** При запуске приложения: продолжает прежний вход, если он сохранился. */
    async start(): Promise<void> {
      if (connection) return;
      try {
        const [project, account] = [await loadProject(), await readAccount(store)];
        const saved = project && account && (await connect(project, true));
        const user = await saved?.restore();
        // Пока читали, владелец мог войти сам.
        if (!connection && saved && user && user.accountId === account?.id) await attach(saved, user);
      } finally {
        if (!connection) setState({ session: 'out' });
      }
    },

    async signIn(project: Project, email: string, password: string): Promise<SignInResult> {
      let next: Connection | undefined;
      let user: User;
      await Promise.allSettled([leaving, running]);
      try {
        next = await connect(project, false);
        user = await next.signIn(email, password);
        // Таблиц может не быть: лучше узнать до того, как устройство связано с записью.
        await next.transport.pull(Number.MAX_SAFE_INTEGER);
      } catch (error) {
        await next?.signOut();
        return { kind: 'failed', problem: problemOf(error) };
      }
      const ready = next;
      const account = { id: user.accountId, email: user.email };
      const finish = async (mode: LinkMode) => {
        await linkAccount(store, account, mode);
        await saveProject(project);
        await ready.keep();
        await attach(ready, user);
      };
      const previous = await readAccount(store);
      if (previous && previous.id !== account.id) {
        return {
          kind: 'question',
          previous,
          next: account,
          answer: (mode) => (mode ? finish(mode) : ready.signOut()),
        };
      }
      await finish('keep');
      return { kind: 'done' };
    },

    /** Данные остаются на устройстве, сессия стирается. */
    signOut(): Promise<void> {
      const current = connection;
      detach();
      const left = Promise.allSettled([leaving, running]).then(() => current?.signOut());
      leaving = left;
      return left;
    },

    /**
     * Ждёт удачного прохода, начатого после вызова. Один проход запускает сразу, не дожидаясь паузы после ошибки,
     * дальше пробует обычное расписание. Пока проход не удался, ответа нет.
     */
    async whenFresh(signal: AbortSignal): Promise<Freshness> {
      const before = begun;
      const changed = () =>
        new Promise<void>((resolve) => {
          const stop = () => {
            listeners.delete(stop);
            signal.removeEventListener('abort', stop);
            resolve();
          };
          listeners.add(stop);
          signal.addEventListener('abort', stop);
        });
      let isAsked = false;
      for (;;) {
        if (signal.aborted) return 'stopped';
        if (passed > before) return 'fresh';
        if (!connection && state.session !== 'starting') return 'none';
        const next = changed();
        if (state.session === 'in' && !isAsked) {
          isAsked = true;
          // Идущий проход мог прочитать сервер раньше вопроса.
          void Promise.resolve(running).then(run);
        }
        await next;
      }
    },

    /** Кнопка «Синхронизировать»: без пауз и ожидания. */
    async syncNow(): Promise<void> {
      failures = 0;
      notBefore = 0;
      await running;
      await store.outbox.retryNow();
      await run();
    },
  };
}

export type SyncRuntime = ReturnType<typeof createRuntime>;
