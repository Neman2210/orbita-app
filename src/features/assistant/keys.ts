import { useEffect, useSyncExternalStore } from 'react';
import { getPlatform } from '@/platform';

/** Ключ Claude лежит только в `secrets` платформы. Здесь помним лишь, есть ли он. */
const secret = 'anthropic';
let has: boolean | undefined;
const listeners = new Set<() => void>();
const publish = (next: boolean) => {
  has = next;
  listeners.forEach((listener) => listener());
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export async function readKey(): Promise<string | null> {
  const key = await getPlatform()
    .secrets.get(secret)
    .catch(() => null);
  if (has !== Boolean(key)) publish(Boolean(key));
  return key || null;
}

/** `undefined`, пока хранилище не ответило. */
export function useHasKey(): boolean | undefined {
  useEffect(() => void readKey(), []);
  return useSyncExternalStore(subscribe, () => has);
}

/** Ключ идёт в заголовок запроса, а туда годятся только печатные латинские знаки. */
const allowed = /^[\x21-\x7e]{8,400}$/;

/** Причина отказа на русском или `null`, если ключ сохранён. */
export async function saveKey(input: string): Promise<string | null> {
  const key = input.trim();
  if (!key) return 'Вставь ключ';
  if (!allowed.test(key)) return 'Это не похоже на ключ: в нём только латинские буквы, цифры и знаки, без пробелов';
  const { secrets } = getPlatform();
  try {
    await secrets.set(secret, key);
    if ((await secrets.get(secret)) !== key) throw new Error('Ключ не прочитался');
  } catch {
    return 'Не удалось сохранить ключ: хранилище ключей на этом устройстве недоступно';
  }
  publish(true);
  return null;
}

export async function deleteKey(): Promise<boolean> {
  try {
    await getPlatform().secrets.delete(secret);
  } catch {
    return false;
  }
  publish(false);
  return true;
}
