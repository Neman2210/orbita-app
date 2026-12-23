import type { DataStore } from '@/data/store';
import { byteLength, limits, rejectText, SyncError, type SyncTransport } from './protocol';
import { readAccount, readCursor, writeCursor } from './state';

/** Пока шёл запрос, устройство связали с другой учётной записью: его ответ больше не наш. */
export class AccountChangedError extends Error {}

/** Столько раз подряд сводим одну запись. Больше бывает, только если её без остановки правят в другом месте. */
const maxConflicts = 5;

/**
 * Один проход: сначала отправка, потом приём. Обрыв в любой точке безопасен: ответ сервера и его следы в базе
 * ложатся одной транзакцией, а неподтверждённое отправляется снова, и сервер узнаёт версию.
 */
export async function syncOnce(store: DataStore, transport: SyncTransport, accountId: string): Promise<void> {
  const conflicts = new Map<string, number>();

  const commit = (run: () => Promise<void>) =>
    store.atomically(async () => {
      if ((await readAccount(store))?.id !== accountId) throw new AccountChangedError();
      await run();
    });

  /** Возвращает `false`, когда отправлять нечего. */
  async function pushBatch(): Promise<boolean> {
    const ready = await store.outbox.outgoing(limits.items);
    if (ready.length === 0) return false;
    const batch: typeof ready = [];
    // Половина предела: перевод строки JSON в аргумент функции добавляет знаки.
    let room = limits.batchBytes / 2;
    for (const item of ready) {
      const size = byteLength(JSON.stringify(item.record));
      if (size > limits.recordBytes) {
        await store.outbox.fail(item.row.key, rejectText['too-large']);
        continue;
      }
      room -= size + 100;
      if (room < 0) break;
      batch.push(item);
    }
    if (batch.length === 0) return true;

    const answers = await transport.push(batch.map(({ row, record }) => ({ table: row.table, record: { ...record } })));
    if (answers.length !== batch.length) throw new SyncError('server');
    await commit(async () => {
      for (const [index, { row, record }] of batch.entries()) {
        const answer = answers[index];
        if (answer?.status === 'accepted' || answer?.status === 'seen') await store.outbox.ack(row.key, record);
        else if (answer?.status === 'rejected') await store.outbox.fail(row.key, rejectText[answer.reason] ?? rejectText.invalid);
        else if (answer?.status === 'conflict') {
          // Проигравший текст заметки ложится копией здесь же. Победила наша правка: она уйдёт снова, уже поверх этой версии.
          await store.applyRemote(row.table, [answer.current]);
          const count = (conflicts.get(row.key) ?? 0) + 1;
          conflicts.set(row.key, count);
          if (count > maxConflicts) await store.outbox.fail(row.key, 'запись всё время меняется на другом устройстве');
        } else throw new SyncError('server');
      }
    });
    return true;
  }

  async function pull(): Promise<void> {
    for (;;) {
      const after = await readCursor(store);
      const page = await transport.pull(after);
      await commit(async () => {
        const tables = new Map<string, unknown[]>();
        for (const { table, record } of page.items) tables.set(table, [...(tables.get(table) ?? []), record]);
        for (const [table, records] of tables) await store.applyRemote(table, records);
        if (page.cursor > (await readCursor(store))) await writeCursor(store, page.cursor);
      });
      if (!page.more || page.cursor <= after) return;
    }
  }

  // Приём мог создать копию заметки, а владелец что-то дописать: они уходят следующим кругом.
  for (let round = 0; round < 3; round++) {
    while (await pushBatch());
    await pull();
    if ((await store.outbox.outgoing(1)).length === 0) return;
  }
}
