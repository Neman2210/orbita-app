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

export async function readKey({ id, secret }: Adapter): Promise<string | null> {
  const key = await getPlatform()
    .secrets.get(secret)
    .catch(() => null);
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
    await secrets.set(adapter.secret, key);
    if ((await secrets.get(adapter.secret)) !== key) throw new Error('Ключ не прочитался');
  } catch {
    return 'Не удалось сохранить ключ: хранилище ключей на этом устройстве недоступно';
  }
  publish(adapter.id, true);
  return null;
}

export async function deleteKey(adapter: Adapter): Promise<boolean> {
  try {
    await getPlatform().secrets.delete(adapter.secret);
  } catch {
    return false;
  }
  publish(adapter.id, false);
  return true;
}
