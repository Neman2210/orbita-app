import { createClient, isAuthRetryableFetchError, type AuthError, type Session } from '@supabase/supabase-js';
import type { Connection, User } from './connection';
import type { Project } from './project';
import { SyncError, type PullPage, type PushAnswer } from './protocol';
import type { Vault } from './vault';

const timeout = 30_000;
/** Имя своё у каждого клиента: на одинаковые supabase-js пишет предупреждение. */
let clients = 0;

const fetchWithTimeout: typeof fetch = (input, init) => {
  const limit = AbortSignal.timeout(timeout);
  return fetch(input, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, limit]) : limit });
};

/** Половинку эмодзи и нулевой знак PostgreSQL в json не примет, а видимого текста в них нет. */
const cleanText = (_key: string, value: unknown): unknown =>
  typeof value === 'string' ? value.replace(/\p{Surrogate}/gu, '\ufffd').replaceAll('\0', '') : value;

function authProblem(error: AuthError): SyncError {
  if (isAuthRetryableFetchError(error)) return new SyncError(error.status ? 'server' : 'offline');
  if (error.status === 429) return new SyncError('busy');
  if (/api key/i.test(error.message)) return new SyncError('project');
  return new SyncError((error.status ?? 500) >= 500 ? 'server' : 'credentials');
}

function callProblem(status: number, code: string, message: string): SyncError {
  if (status === 0) return new SyncError('offline');
  if (/api key/i.test(message)) return new SyncError('project');
  if (status === 401 || message.includes('not signed in')) return new SyncError('expired');
  // Функции нет, таблицы нет или права не выданы.
  if (status === 404 || ['PGRST202', '42P01', '42883', '42501'].includes(code)) return new SyncError('setup');
  return new SyncError('server');
}

export function connectSupabase(project: Project, vault: Vault): Connection {
  const storageKey = `orbita-sync-${clients++}`;
  const client = createClient(project.url, project.key, {
    auth: {
      storageKey,
      // Библиотека хранит под другими именами только части других видов входа.
      storage: {
        getItem: (key) => (key === storageKey ? vault.read() : null),
        setItem: (key, value) => (key === storageKey ? vault.write(value) : undefined),
        removeItem: (key) => (key === storageKey ? vault.clear() : undefined),
      },
      persistSession: true,
      // Сессия обновляется перед запросом, если истекла: таймеры в фоне не нужны.
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: { fetch: fetchWithTimeout },
  });

  const userOf = ({ user }: Session): User => ({
    accountId: `${new URL(project.url).hostname}/${user.id}`,
    email: user.email ?? '',
  });

  async function session(): Promise<Session | null> {
    const { data, error } = await client.auth.getSession();
    if (error && isAuthRetryableFetchError(error)) throw authProblem(error);
    return data.session;
  }

  async function call<T>(name: string, args: Record<string, unknown>): Promise<T> {
    if (!navigator.onLine) throw new SyncError('offline');
    if (!(await session())) throw new SyncError('expired');
    const answer = await client.rpc(name, args);
    if (answer.error) throw callProblem(answer.status, answer.error.code, answer.error.message);
    return answer.data as T;
  }

  return {
    transport: {
      async push(items) {
        const answers = await call<PushAnswer[]>('orbita_push', { p_items: JSON.stringify(items, cleanText) });
        if (!Array.isArray(answers)) throw new SyncError('server');
        return answers;
      },
      async pull(after) {
        const page = await call<PullPage | null>('orbita_pull', { p_after: after });
        if (!Array.isArray(page?.items) || typeof page.cursor !== 'number') throw new SyncError('server');
        return page;
      },
    },
    isPersistent: () => vault.isPersistent(),
    async restore() {
      // Без сети сессию не обновить, но кто вошёл, известно: `getSession` ошибку сети не считает выходом.
      const saved = await vault.read();
      if (saved === null) return null;
      try {
        const current = await session();
        return current && userOf(current);
      } catch {
        return userOf(JSON.parse(saved) as Session);
      }
    },
    async signIn(email, password) {
      if (!navigator.onLine) throw new SyncError('offline');
      const { data, error } = await client.auth.signInWithPassword({ email, password });
      if (error) throw authProblem(error);
      return userOf(data.session);
    },
    keep: () => vault.keep(),
    async signOut() {
      // Без сети сервер не узнает о выходе, но на устройстве сессии уже не будет.
      await client.auth.signOut({ scope: 'local' }).catch(() => undefined);
      await vault.clear();
    },
  };
}
