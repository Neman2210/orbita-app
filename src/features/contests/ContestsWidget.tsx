import { ArrowUpRight, Trophy } from 'lucide-react';
import { useNavigate } from 'react-router';
import type { WidgetProps, WidgetSize } from '@/app/feature';
import { Card, EmptyState, FitList, IconButton } from '@/design';
import { cx } from '@/lib/cx';
import styles from './ContestsWidget.module.css';
import { useAlmatyDay, useContests } from './useContests';
import { geoTitles, leftText, pickForWidget, plural, shortDate } from './view';

const limits: Record<WidgetSize, number> = { S: 1, M: 4, L: 8, XL: 16 };

const statusWords: Partial<Record<string, string>> = { saved: 'сохранено', applied: 'заявка подана' };

export default function ContestsWidget({ size }: WidgetProps) {
  const navigate = useNavigate();
  const today = useAlmatyDay();
  const data = useContests();
  const contests = data && pickForWidget(data.contests);
  const open = data?.contests.filter(({ gone, mark }) => !gone && mark?.status !== 'hidden').length ?? 0;

  return (
    <Card
      icon={Trophy}
      caption="Конкурсы"
      action={
        // В маленьком виджете телефона рядом с кнопкой не помещается название.
        size !== 'S' && (
          <IconButton size="sm" icon={ArrowUpRight} label="Открыть конкурсы" onClick={() => void navigate('/contests')} />
        )
      }
    >
      {contests?.length === 0 && (
        <EmptyState
          compact
          title="Сохранённых пока нет"
          text={
            size !== 'S' &&
            (open > 0
              ? `В списке ${plural(open, 'открытый конкурс', 'открытых конкурса', 'открытых конкурсов')}.`
              : 'Ближайшие сроки и новые находки будут здесь.')
          }
        />
      )}
      {contests && contests.length > 0 && (
        <FitList columns={size === 'XL' ? 2 : 1} className={size === 'S' ? styles.single : styles.list}>
          {contests.slice(0, limits[size]).map(({ id, event, mark, due, dueWord, left }) => (
            <li key={id}>
              <span className={cx(styles.when, left !== null && left <= 3 && styles.soon)}>
                <strong>{due ? shortDate(due, today) : '–'}</strong>
                <span>{left === null ? 'без даты' : left <= 30 ? leftText(left) : dueWord}</span>
              </span>
              <span className={styles.what}>
                <span>{event.title}</span>
                <span>
                  {[mark ? statusWords[mark.status] : 'новое', event.geo === 'unknown' ? event.type : geoTitles[event.geo]]
                    .filter(Boolean)
                    .join(', ')}
                </span>
              </span>
            </li>
          ))}
        </FitList>
      )}
    </Card>
  );
}
