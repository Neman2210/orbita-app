import { GraduationCap } from 'lucide-react';
import { Link } from 'react-router';
import type { WidgetProps, WidgetSize } from '@/app/feature';
import { useExternalEvents, type ExternalEvent, type ExternalEventKind } from '@/data';
import { Card, EmptyState, FitList } from '@/design';
import { addDays, campusNow, formatDayMonth, parseIsoDate, toMinutes } from '@/lib/date';
import { useNow } from '@/lib/useNow';
import styles from './CampusWidget.module.css';
import { useCampusStatus } from './state';
import { kindTitles, placeOf } from './text';

const limits: Record<WidgetSize, number> = { S: 1, M: 4, L: 8, XL: 16 };

function dayTitle(date: string, today: string): string {
  if (date === today) return 'Сегодня';
  if (date === addDays(today, 1)) return 'Завтра';
  return formatDayMonth(parseIsoDate(date));
}

/** Сдано, оценено, закрыто или сдавать не нужно: ждать этого срока незачем. */
const settled: readonly (string | null)[] = ['SUBMITTED', 'GRADED', 'CLOSED', 'NO_SUBMISSION'];

/** Ближайшая неделя. Заодно пример виджета: живые данные, четыре размера, гибкая высота. */
export default function CampusWidget({ size }: WidgetProps) {
  return <CampusEvents size={size} caption="Кампус" empty="Занятия, экзамены и дедлайны на неделю появятся здесь." />;
}

export function CampusEvents({
  size,
  caption,
  empty,
  kinds,
}: WidgetProps & {
  caption: string;
  empty: string;
  /** Без списка: всё, в том числе сроки сдачи. */
  kinds?: readonly ExternalEventKind[];
}) {
  const { date: today, minutes } = campusNow(useNow());
  const status = useCampusStatus();
  const events = useExternalEvents({ from: today, to: addDays(today, 7), sources: ['campus'], kinds });

  const isAhead = ({ date, startTime, endTime }: ExternalEvent) => {
    const isOvernight = startTime !== null && endTime !== null && endTime < startTime;
    const end = isOvernight ? '24:00' : (endTime ?? startTime);
    return date > today || end === null || toMinutes(end) > minutes;
  };
  /** Для сегодняшнего занятия полезнее, сколько осталось. */
  const whenText = ({ date, startTime, kind }: ExternalEvent) => {
    const left = date === today && startTime !== null && kind !== 'deadline' ? toMinutes(startTime) - minutes : Infinity;
    return left <= 0 ? 'уже идёт' : left < 60 ? `через ${left} мин` : dayTitle(date, today);
  };
  const upcoming = events?.filter(({ status: state }) => !settled.includes(state)).filter(isAhead).slice(0, limits[size]);

  return (
    <Card
      icon={GraduationCap}
      caption={caption}
      action={size !== 'S' && status?.problem === 'expired' && <Link to="/campus" className={styles.open}>Нужен вход</Link>}
    >
      {upcoming?.length === 0 && status !== undefined && (
        <EmptyState
          compact
          title={status ? 'Ближайших занятий нет' : 'Кампус не подключён'}
          text={size !== 'S' && empty}
          action={
            !status && (
              <Link to="/campus" className={styles.open}>
                Открыть кампус
              </Link>
            )
          }
        />
      )}
      {upcoming && upcoming.length > 0 && (
        <FitList columns={size === 'XL' ? 2 : 1} className={size === 'S' ? styles.single : styles.list}>
          {upcoming.map((event) => (
            <li key={event.id}>
              <span className={styles.when}>
                <strong>{event.kind === 'deadline' && event.endTime === '24:00' ? '24:00' : (event.startTime ?? '–')}</strong>
                <span>{whenText(event)}</span>
              </span>
              <span className={styles.what}>
                <span>{event.title}</span>
                <span>{[kindTitles[event.kind], placeOf(event)].filter(Boolean).join(', ')}</span>
              </span>
            </li>
          ))}
        </FitList>
      )}
    </Card>
  );
}
