import { open, readFile, rename, rm } from 'node:fs/promises';
import type { z } from 'zod';

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code ?? '';

/** Антивирус и индексатор ненадолго занимают свежий файл, Windows отвечает на это EPERM или EBUSY. */
async function patiently<T>(run: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      if (attempt >= 5 || !['EPERM', 'EBUSY', 'EACCES'].includes(codeOf(error))) throw error;
      await pause(40 * attempt);
    }
  }
}

/** Рядом с целевым файлом, затем переименование: при обрыве остаётся либо старый файл целиком, либо новый. */
async function writeWhole(path: string, text: string): Promise<void> {
  const draft = `${path}.tmp`;
  const file = await patiently(() => open(draft, 'w'));
  try {
    await file.writeFile(text, 'utf8');
    await file.sync();
  } finally {
    await file.close();
  }
  await patiently(() => rename(draft, path));
}

export interface JsonFile<T> {
  read(): Promise<T>;
  /** Правки идут по очереди, каждая от последнего сохранённого значения. */
  update(change: (current: T) => T): Promise<T>;
}

/**
 * Небольшой файл main в профиле приложения. Рядом лежит копия `.bak`: битый файл восстанавливается из неё,
 * а сам откладывается в `.broken`. Ошибка чтения, при которой файл цел, не превращается в пустое значение.
 */
export function createJsonFile<T>(path: string, schema: z.ZodType<T, unknown>, empty: T): JsonFile<T> {
  let known: T | undefined;
  let queue: Promise<unknown> = Promise.resolve();

  const inTurn = <R>(run: () => Promise<R>): Promise<R> => {
    const result = queue.then(run).catch((error: unknown) => {
      // Текст ошибки уходит странице, а в нём путь профиля с именем владельца.
      throw new Error(`Не удалось прочитать или сохранить данные приложения ${codeOf(error)}`.trim());
    });
    queue = result.catch(() => undefined);
    return result;
  };

  /** `undefined`: файла нет. `null`: файл битый. */
  async function readOne(file: string): Promise<T | null | undefined> {
    let text: string;
    try {
      text = await patiently(() => readFile(file, 'utf8'));
    } catch (error) {
      if (codeOf(error) === 'ENOENT') return undefined;
      throw error;
    }
    try {
      return schema.parse(JSON.parse(text));
    } catch {
      return null;
    }
  }

  async function load(): Promise<T> {
    if (known !== undefined) return known;
    const main = await readOne(path);
    if (main === null) {
      await rm(`${path}.broken`, { force: true });
      await patiently(() => rename(path, `${path}.broken`));
    }
    known = main ?? (await readOne(`${path}.bak`)) ?? empty;
    return known;
  }

  return {
    read: () => inTurn(load),
    update: (change) =>
      inTurn(async () => {
        const next = schema.parse(change(await load()));
        const text = JSON.stringify(next);
        await writeWhole(path, text);
        known = next;
        // Копия нужна только на случай порчи файла: без неё правка всё равно сохранена.
        await writeWhole(`${path}.bak`, text).catch(() => undefined);
        return next;
      }),
  };
}
