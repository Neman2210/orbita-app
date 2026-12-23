import { GraduationCap } from 'lucide-react';
import type { WidgetProps, WidgetSize } from '@/app/feature';
import { useExternalEvents, type ExternalEvent, type ExternalEventKind } from '@/data';
import { Card, EmptyState, FitList } from '@/design';
import { addDays, campusNow, formatDayMonth, parseIsoDate, toMinutes } from '@/lib/date';
import { useNow } from '@/lib/useNow';
import styles from './CampusWidget.module.css';

const kindTitles: Record<ExternalEventKind, string> = {
  lecture: 'Лекция',
  practice: 'Практика',
  exam: 'Экзамен',
  deadline: 'Дедлайн',
  other: 'Событие',
};

const limits: Record<WidgetSize, number> = { S: 1, M: 4, L: 8, XL: 16 };

function dayTitle(date: string, today: string): string {
  if (date === today) return 'Сегодня';
  if (date === addDays(today, 1)) return 'Завтра';
  return formatDayMonth(parseIsoDate(date));
}

/** Ближайшая неделя. Заодно пример виджета: живые данные, четыре размера, гибкая высота. */
export default function CampusWidget({ size }: WidgetProps) {
  const { date: today, minutes } = campusNow(useNow());
  const events = useExternalEvents({ from: today, to: addDays(today, 7), sources: ['campus'] });

  const isAhead = ({ date, startTime, endTime }: ExternalEvent) => {
    const end = endTime ?? startTime;
    return date > today || end === null || toMinutes(end) > minutes;
  };
  const upcoming = events?.filter(isAhead).slice(0, limits[size]);

  return (
    <Card icon={GraduationCap} caption="Кампус">
      {upcoming?.length === 0 && (
        <EmptyState
          compact
          title="Ближайших занятий нет"
          text={size !== 'S' && 'Занятия, экзамены и дедлайны на неделю появятся здесь.'}
        />
      )}
      {upcoming && upcoming.length > 0 && (
        <FitList columns={size === 'XL' ? 2 : 1} className={size === 'S' ? styles.single : styles.list}>
          {upcoming.map(({ id, kind, title, date, startTime, room, online }) => (
            <li key={id}>
              <span className={styles.when}>
                <strong>{startTime ?? '–'}</strong>
                <span>{dayTitle(date, today)}</span>
              </span>
              <span className={styles.what}>
                <span>{title}</span>
                <span>{[kindTitles[kind], room ?? (online ? 'онлайн' : null)].filter(Boolean).join(', ')}</span>
              </span>
            </li>
          ))}
        </FitList>
      )}
    </Card>
  );
}
