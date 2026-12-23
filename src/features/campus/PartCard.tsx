import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { Card, EmptyState, type CardProps } from '@/design';
import type { CampusPart, CampusParts } from './engine';
import { useIsLoading } from './service';
import { useCampusStatus, usePart, type CampusProblem, type PartState } from './state';
import styles from './campus.module.css';
import { plural, updatedAt } from './text';

/** Что не так с этой частью. Тон спокойный: данные на экране всё равно есть или скоро будут. */
function noteOf({ result, kept, skipped, isStoredPartial }: PartState, fetchedAt: number | undefined, common: CampusProblem | null): string | null {
  const reasons = {
    ok: null,
    incomplete: 'Загружено не полностью.',
    'format-changed': 'Сайт кампуса изменился, эти данные прочитать не удалось.',
    failed: 'Кампус ответил ошибкой на этой странице.',
    queue: 'Не обновлено: кампус поставил в очередь. Нажми «Обновить» через минуту.',
    offline: 'Не обновлено: не было сети.',
    timeout: 'Не обновлено: кампус не ответил вовремя.',
    overloaded: 'Не обновлено: кампус был перегружен.',
    'not-shared': 'В «Сегодня» и «Неделю» эти данные не попали.',
  };
  // То же самое уже сказано над карточками.
  const reason = result === common ? null : reasons[result];
  const partial = isStoredPartial && result !== 'incomplete' ? 'Загружено не полностью.' : null;
  const saved = reason !== null && kept && fetchedAt !== undefined ? `Показано сохранённое ${updatedAt(fetchedAt)}.` : null;
  const lost = skipped > 0 ? `Не удалось прочитать ${plural(skipped, 'запись', 'записи', 'записей')}.` : null;
  return [reason, saved, partial, lost].filter(Boolean).join(' ') || null;
}

/** Карточка одной части данных: загрузка, пусто и пометки о качестве одинаковы везде. */
export function PartCard<P extends CampusPart>({
  part,
  icon,
  isEmpty,
  emptyTitle,
  emptyText,
  children,
  ...card
}: Omit<CardProps, 'children' | 'action'> & {
  part: P;
  icon: LucideIcon;
  isEmpty: (data: CampusParts[P]) => boolean;
  emptyTitle: string;
  emptyText?: string;
  children: (data: CampusParts[P]) => ReactNode;
}) {
  const stored = usePart(part);
  const status = useCampusStatus();
  const state = status?.parts[part];
  const isLoading = useIsLoading();
  const note = state && noteOf(state, stored?.fetchedAt, status.problem);

  return (
    <Card icon={icon} {...card}>
      {note && <p className={styles.note}>{note}</p>}
      {stored === null && !note && <EmptyState compact title={isLoading ? 'Загружаю' : 'Ещё не загружено'} />}
      {stored && (isEmpty(stored.data) ? <EmptyState compact title={emptyTitle} text={emptyText} /> : children(stored.data))}
    </Card>
  );
}
