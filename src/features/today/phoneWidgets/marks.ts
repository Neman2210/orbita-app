import { addDays, type IsoDate } from '@/lib/date';
import { isOverruled, settleDone } from '../../planner/actions';

/**
 * Галочки из виджетов iPhone. Каждое нажатие это своя запись, поэтому виджет и приложение не затирают друг друга:
 * приложение убирает ровно те строки, которые прочитало. Формат общий со Swift
 * (ios/App/Rules/Sources/Rules/Widgets/WidgetMark.swift), примеры лежат в widgets.json.
 *
 * Запись видят и чужие приложения, подписанные тем же Apple ID, поэтому строка проверяется целиком, а изменить она
 * может только «сделано» у дела, которое уже есть в базе.
 */
export interface WidgetMark {
  id: string;
  /** День дела в снимке: у повтора это сам повтор. */
  day: IsoDate;
  done: boolean;
  /** Когда нажали, миллисекунды. */
  at: number;
}

const format = /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\/(\d{4}-\d{2}-\d{2})\/([01])\/([1-9]\d{0,14})$/;

export function parseMark(text: string): WidgetMark | null {
  const [, id = '', day = '', done, at] = format.exec(text) ?? [];
  if (!id || addDays(day, 0) !== day) return null;
  return { id, day, done: done === '1', at: Number(at) };
}

/** Часы могли подвести на минуты. Отметка дальше суток впереди сделала бы дело неизменным для других устройств. */
const furthest = 24 * 60 * 60_000;

/**
 * Переносит отметки в базу. `isFresh: false`: правок с других устройств ещё ждём, поэтому только отбрасывает то, что
 * уже ничего не изменит. Возвращает строки, которые больше не нужны: применённые, проигравшие более новой правке,
 * отметки неизвестных дел и мусор. Не вышло записать: строка остаётся до следующего раза.
 */
export async function settleMarks(texts: readonly string[], isFresh: boolean, report: (error: unknown) => void): Promise<string[]> {
  const settled: string[] = [];
  /** Решает последнее нажатие, прежние уходят вместе с ним. */
  const last = new Map<string, { mark: WidgetMark; texts: string[] }>();
  for (const text of texts) {
    const mark = parseMark(text);
    if (!mark || mark.at > Date.now() + furthest) {
      settled.push(text);
      continue;
    }
    const key = `${mark.id}/${mark.day}`;
    const known = last.get(key);
    last.set(key, { mark: known && known.mark.at > mark.at ? known.mark : mark, texts: [...(known?.texts ?? []), text] });
  }
  for (const { mark, texts: own } of last.values()) {
    try {
      if (isFresh) await settleDone(mark.id, mark.day, mark.done, mark.at);
      else if (!(await isOverruled(mark.id, mark.day, mark.at))) continue;
      settled.push(...own);
    } catch (error) {
      report(error);
    }
  }
  return settled;
}
