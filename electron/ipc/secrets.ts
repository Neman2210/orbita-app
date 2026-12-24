import { join } from 'node:path';
import { app, safeStorage } from 'electron';
import { z } from 'zod';
import { createJsonFile } from '../desktop/jsonFile.ts';
import { handle } from './guard.ts';

const key = z.string().min(1).max(100);
/** Значения зашифрованы Windows для этой учётной записи и лежат в base64. */
const entry = z.tuple([z.string(), z.string()]);
const storeSchema = z.object({
  values: z.array(z.unknown()).transform((rows) => rows.filter((row) => entry.safeParse(row).success) as z.output<typeof entry>[]),
});

/** Значения ключей не попадают ни в журнал, ни в тексты ошибок. */
export function registerSecrets(): void {
  const file = createJsonFile(join(app.getPath('userData'), 'secrets.json'), storeSchema, { values: [] });
  /** Без шифрования на диск не пишем: ключ живёт до выхода, `isPersistent` об этом предупреждает. */
  const memory = new Map<string, string>();
  const canEncrypt = () => safeStorage.isEncryptionAvailable();

  const without = (values: [string, string][], name: string) => values.filter(([stored]) => stored !== name);

  function encrypt(value: string): string {
    try {
      return safeStorage.encryptString(value).toString('base64');
    } catch {
      throw new Error('Windows не смогла зашифровать ключ');
    }
  }

  handle('secrets:is-persistent', [], canEncrypt);
  handle('secrets:get', [key], async (name) => {
    const inMemory = memory.get(name);
    if (inMemory !== undefined) return inMemory;
    const stored = new Map((await file.read()).values).get(name);
    if (stored === undefined || !canEncrypt()) return null;
    try {
      return safeStorage.decryptString(Buffer.from(stored, 'base64'));
    } catch {
      // Профиль перенесли с другого ПК или запись испорчена: ключ нужно ввести снова.
      return null;
    }
  });
  handle('secrets:set', [key, z.string().max(10_000)], async (name, value) => {
    if (!canEncrypt()) {
      memory.set(name, value);
      return;
    }
    const encrypted = encrypt(value);
    await file.update(({ values }) => ({ values: [...without(values, name), [name, encrypted]] }));
    memory.delete(name);
  });
  handle('secrets:delete', [key], async (name) => {
    memory.delete(name);
    await file.update(({ values }) => ({ values: without(values, name) }));
  });
}
