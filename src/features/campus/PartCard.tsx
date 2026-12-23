import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { Card, EmptyState, type CardProps } from '@/design';
import type { CampusPart, CampusParts } from './engine';
import { useIsLoading } from './service';
import { useCampusStatus, usePart, type PartState } from './state';
import styles from './campus.module.css';
import { plural, updatedAt } from './text';

/** Что не так с этой частью. Тон спокойный: данные на экране всё равно есть или скоро будут. */
function noteOf({ result, kept, skipped }: PartState, fetchedAt: number | undefined): string | null {
  const reasons = {
    ok: null,
    incomplete: 'Загружено не полностью.',
    'format-changed': 'Сайт кампуса изменился, эти данные прочитать не удалось.',
    failed: 'Кампус ответил ошибкой на этой странице.',
    'not-shared': 'В «Сегодня» и «Неделю» эти данные не попали.',
  };
  const saved = kept && fetchedAt !== undefined ? `Показано сохранённое ${updatedAt(fetchedAt)}.` : null;
  const lost = skipped > 0 ? `Не удалось прочитать ${plural(skipped, 'запись', 'записи', 'записей')}.` : null;
  return [reasons[result], saved, lost].filter(Boolean).join(' ') || null;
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
  const state = useCampusStatus()?.parts[part];
  const isLoading = useIsLoading();
  const note = state && noteOf(state, stored?.fetchedAt);

  return (
    <Card icon={icon} {...card}>
      {note && <p className={styles.note}>{note}</p>}
      {stored === null && !note && <EmptyState compact title={isLoading ? 'Загружаю' : 'Ещё не загружено'} />}
      {stored && (isEmpty(stored.data) ? <EmptyState compact title={emptyTitle} text={emptyText} /> : children(stored.data))}
    </Card>
  );
}
