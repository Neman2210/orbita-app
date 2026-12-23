import type { OrbitaDatabase } from './db';
import { useLive } from './live';
import {
  externalEventSchema,
  type ExternalEvent,
  type ExternalEventInput,
  type ExternalEventKind,
  type ExternalSource,
} from './schema';

export interface ExternalEventQuery {
  /** Обе границы включены, `ГГГГ-ММ-ДД`. */
  from: string;
  to: string;
  /** Не указано: все виды. */
  kinds?: readonly ExternalEventKind[];
  /** Не указано: все источники. */
  sources?: readonly ExternalSource[];
}

/** По дате, потом по времени. События без времени идут первыми в своём дне. */
const byTime = (a: ExternalEvent, b: ExternalEvent) =>
  a.date.localeCompare(b.date) ||
  (a.startTime ?? '').localeCompare(b.startTime ?? '') ||
  a.title.localeCompare(b.title, 'ru');

/** Занятия и сроки для «Плана дня», «Недели» и виджетов. Пишут campus и contests, остальные читают. */
export function createExternalEvents(db: OrbitaDatabase) {
  const table = db.externalEvents;

  const matching = ({ from, to, kinds, sources }: ExternalEventQuery) =>
    table
      .where('date')
      .between(from, to, true, true)
      .filter(({ kind, source }) => (!kinds || kinds.includes(kind)) && (!sources || sources.includes(source)));

  const list = async (query: ExternalEventQuery): Promise<ExternalEvent[]> =>
    (await matching(query).toArray()).sort(byTime);

  /**
   * Заменяет события источника видов `kinds` с `from` по `to` одной транзакцией: читатели видят либо
   * старый набор, либо новый. Пустой `events` убирает всё, чего у источника больше нет.
   * Чужие строки не затрагиваются.
   *
   * `externalId` это одно событие. Если оно уже есть вне диапазона, значит его перенесли: старая строка
   * заменяется новой. Если под этим id лежит событие другого вида или курса, источник выдал негодный id:
   * вся замена отклоняется, ничего не стёрто.
   */
  async function replaceRange(
    source: ExternalSource,
    { from, to, kinds }: { from: string; to: string; kinds: readonly ExternalEventKind[] },
    events: readonly ExternalEventInput[],
    fetchedAt = Date.now(),
  ): Promise<void> {
    if (from > to) throw new Error(`Неверный диапазон: ${from} позже ${to}`);
    const records = events.map((event) =>
      externalEventSchema.parse({ ...event, id: `${source}:${event.externalId}`, source, updatedAt: fetchedAt }),
    );
    const stray = records.find(({ date, kind }) => date < from || date > to || !kinds.includes(kind));
    // Иначе такое событие никогда не удалилось бы следующей заменой того же диапазона.
    if (stray) throw new Error(`Событие ${stray.id} вне заменяемого диапазона`);
    const ids = new Set<string>();
    for (const { id } of records) {
      if (ids.has(id)) throw new Error(`Событие ${id} пришло дважды`);
      ids.add(id);
    }
    await db.transaction('rw', table, async () => {
      await matching({ from, to, kinds, sources: [source] }).delete();
      // Остались только строки вне диапазона.
      const existing = await table.bulkGet([...ids]);
      existing.forEach((old, index) => {
        const next = records[index];
        if (old && next && (old.kind !== next.kind || old.courseId !== next.courseId)) {
          throw new Error(`id ${old.id} занят другим событием`);
        }
      });
      await table.bulkPut(records);
    });
  }

  /** Убирает всё от одного источника, например при выходе из кампуса. */
  const clear = async (source: ExternalSource): Promise<void> => {
    await table.where('source').equals(source).delete();
  };

  /** Живой список. `undefined`, пока идёт первое чтение. */
  function useExternalEvents({ from, to, kinds, sources }: ExternalEventQuery): ExternalEvent[] | undefined {
    const key = JSON.stringify({ from, to, kinds, sources });
    return useLive(() => list(JSON.parse(key) as ExternalEventQuery), [key]);
  }

  return { externalEvents: { list, replaceRange, clear }, useExternalEvents };
}
