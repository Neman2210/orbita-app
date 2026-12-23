import { useEffect, useSyncExternalStore } from 'react';
import { getPlatform } from '@/platform';
import { adapters, type Adapter, type AdapterId } from './sources';

/**
 * Ключи лежат только в `secrets` платформы. Здесь помним лишь, есть ли ключ: сам он в состояние, базу,
 * сообщения и журналы не попадает.
 */
type Presence = Partial<Record<AdapterId, boolean>>;
let presence: Presence = {};
const listeners = new Set<() => void>();
const publish = (id: AdapterId, has: boolean) => {
  presence = { ...presence, [id]: has };
  listeners.forEach((listener) => listener());
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/**
 * Пока ключ меняется, запросы со старым обрываются, а новые ждут. `keySignal` берут до чтения ключа:
 * сработал сигнал, значит ключ уже другой, и ответ на него никуда не записывается.
 */
const controllers = new Map<AdapterId, AbortController>();
const changes = new Map<AdapterId, Promise<unknown>>();

export function keySignal({ id }: Adapter): AbortSignal {
  const known = controllers.get(id) ?? new AbortController();
  controllers.set(id, known);
  return known.signal;
}

function change<T>({ id }: Adapter, run: () => Promise<T>): Promise<T> {
  controllers.get(id)?.abort();
  controllers.set(id, new AbortController());
  const next = (changes.get(id) ?? Promise.resolve()).then(run, run);
  changes.set(id, next);
  return next;
}

export async function readKey(adapter: Adapter): Promise<string | null> {
  const { id, secret } = adapter;
  await changes.get(id)?.catch(() => undefined);
  const signal = keySignal(adapter);
  const key = await getPlatform()
    .secrets.get(secret)
    .catch(() => null);
  // Ключ сменили, пока хранилище отвечало: прочитанный уже не действует.
  if (signal.aborted) return null;
  if (presence[id] !== Boolean(key)) publish(id, Boolean(key));
  return key || null;
}

/** `undefined`, пока хранилище не ответило. */
export function useKeyPresence(): Presence {
  useEffect(() => {
    for (const adapter of adapters) void readKey(adapter);
  }, []);
  return useSyncExternalStore(subscribe, () => presence);
}

/** Ключ идёт в заголовок запроса, а туда годятся только печатные латинские знаки. */
const allowed = /^[\x21-\x7e]{8,400}$/;

/** Причина отказа на русском или `null`, если ключ сохранён. Текст исключений не показываем. */
export async function saveKey(adapter: Adapter, input: string): Promise<string | null> {
  const key = input.trim();
  if (!key) return 'Вставь ключ';
  if (!allowed.test(key)) return 'Это не похоже на ключ: в нём только латинские буквы, цифры и знаки, без пробелов';
  const { secrets } = getPlatform();
  try {
    await change(adapter, async () => {
      await secrets.set(adapter.secret, key);
      if ((await secrets.get(adapter.secret)) !== key) throw new Error('Ключ не прочитался');
    });
  } catch {
    return 'Не удалось сохранить ключ: хранилище ключей на этом устройстве недоступно';
  }
  publish(adapter.id, true);
  return null;
}

export async function deleteKey(adapter: Adapter): Promise<boolean> {
  try {
    await change(adapter, () => getPlatform().secrets.delete(adapter.secret));
  } catch {
    return false;
  }
  publish(adapter.id, false);
  return true;
}
