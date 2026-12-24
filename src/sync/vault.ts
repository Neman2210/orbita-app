import type { SecretsApi } from '@/platform';

const secretName = 'sync.session';

/**
 * Где лежит сессия Supabase. Постоянное хранилище платформы, если оно есть; иначе память этого окна, и вход
 * придётся повторить. До `keep()` сессия нового входа только в памяти: владелец ещё может передумать.
 */
export function createVault(secrets: SecretsApi, kept: boolean) {
  let memory: string | null = null;
  let isKept = kept;
  const isPersistent = () => secrets.isPersistent().catch(() => false);

  const save = async () => {
    if (memory === null || !(await isPersistent())) return;
    // Хранилище отказало: работаем до перезапуска. Саму ошибку не пишем, в ней может быть значение.
    await secrets.set(secretName, memory).catch(() => undefined);
  };

  return {
    isPersistent,
    async read(): Promise<string | null> {
      // Другое окно могло обновить сессию.
      if (isKept && (await isPersistent())) memory = (await secrets.get(secretName).catch(() => null)) ?? memory;
      return memory;
    },
    async write(value: string): Promise<void> {
      memory = value;
      if (isKept) await save();
    },
    async keep(): Promise<void> {
      isKept = true;
      await save();
    },
    async clear(): Promise<void> {
      memory = null;
      if (isKept) await secrets.delete(secretName).catch(() => undefined);
    },
  };
}

export type Vault = ReturnType<typeof createVault>;
