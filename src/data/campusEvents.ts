import type { OrbitaDatabase } from './db';
import { useLive } from './live';
import { campusEventSchema, type CampusEvent, type CampusEventInput, type CampusEventKind } from './schema';

export interface CampusEventQuery {
  /** Обе границы включены, `ГГГГ-ММ-ДД`. */
  from: string;
  to: string;
  /** Не указано: все виды. */
  kinds?: readonly CampusEventKind[];
}

/** По дате, потом по времени. События без времени идут первыми в своём дне. */
const byTime = (a: CampusEvent, b: CampusEvent) =>
  a.date.localeCompare(b.date) ||
  (a.startTime ?? '').localeCompare(b.startTime ?? '') ||
  a.title.localeCompare(b.title, 'ru');

/** Пишет только раздел campus, остальные читают. */
export function createCampusEvents(db: OrbitaDatabase) {
  const table = db.campusEvents;

  const matching = ({ from, to, kinds }: CampusEventQuery) => {
    const range = table.where('date').between(from, to, true, true);
    return kinds ? range.filter((event) => kinds.includes(event.kind)) : range;
  };

  const list = async (query: CampusEventQuery): Promise<CampusEvent[]> =>
    (await matching(query).toArray()).sort(byTime);

  /**
   * Заменяет события видов `kinds` с `from` по `to` одной транзакцией. Читатели видят либо старый набор, либо новый.
   * Пустой `events` убирает всё, что кампус больше не показывает.
   */
  async function replaceRange(
    from: string,
    to: string,
    kinds: readonly CampusEventKind[],
    events: readonly CampusEventInput[],
    fetchedAt = Date.now(),
  ): Promise<void> {
    if (from > to) throw new Error(`Неверный диапазон: ${from} позже ${to}`);
    const records = events.map((event) => campusEventSchema.parse({ ...event, updatedAt: fetchedAt }));
    const stray = records.find(({ date, kind }) => date < from || date > to || !kinds.includes(kind));
    // Иначе такое событие никогда не удалилось бы следующей заменой того же диапазона.
    if (stray) throw new Error(`Событие ${stray.id} вне заменяемого диапазона`);
    await db.transaction('rw', table, async () => {
      await matching({ from, to, kinds }).delete();
      await table.bulkPut(records);
    });
  }

  /** При выходе из кампуса вместе с `campusCache.clear()`. */
  const clear = () => table.clear();

  /** Живой список. `undefined`, пока идёт первое чтение. */
  function useCampusEvents({ from, to, kinds }: CampusEventQuery): CampusEvent[] | undefined {
    const kindsKey = kinds?.join();
    return useLive(
      () => list({ from, to, kinds: kindsKey === undefined ? undefined : (kindsKey.split(',') as CampusEventKind[]) }),
      [from, to, kindsKey],
    );
  }

  return { campusEvents: { list, replaceRange, clear }, useCampusEvents };
}
