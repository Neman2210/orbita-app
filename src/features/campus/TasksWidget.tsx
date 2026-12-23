import { ClipboardList } from 'lucide-react';
import { Link } from 'react-router';
import type { WidgetProps } from '@/app/feature';
import { Card, EmptyState, FitList } from '@/design';
import { campusNow } from '@/lib/date';
import { useNow } from '@/lib/useNow';
import styles from './CampusWidget.module.css';
import { assignmentsOfTerm, courseOf, currentTerm, groupAssignments } from './engine';
import { useCampusStatus, usePart } from './state';
import { deadlineText, dayTitle, plural } from './text';

/** Что ещё нужно сдать. Задания без срока видны только здесь и в разделе: в план дня их поставить некуда. */
export default function TasksWidget({ size }: WidgetProps) {
  const now = useNow();
  const { date: today } = campusNow(now);
  const status = useCampusStatus();
  const data = usePart('assignments')?.data;
  const groups = data && groupAssignments(assignmentsOfTerm(data, currentTerm(data, today)), now);
  const waiting = groups && [...groups.overdue, ...groups.upcoming, ...groups.noDeadline];
  const first = waiting?.[0];
  const late = groups?.overdue.length ?? 0;

  return (
    <Card
      icon={ClipboardList}
      caption={size === 'S' ? 'Задания' : 'Задания кампуса'}
      action={size !== 'S' && waiting && waiting.length > 0 && <span className={styles.count}>{waiting.length}</span>}
    >
      {!data && status !== undefined && (
        <EmptyState
          compact
          title={status ? 'Заданий ещё нет' : 'Кампус не подключён'}
          action={
            <Link to="/campus" className={styles.open}>
              Открыть кампус
            </Link>
          }
        />
      )}
      {waiting?.length === 0 && <EmptyState compact title="Всё сдано" />}
      {data && first && size === 'S' && (
        <Link to="/campus/assignments" className={styles.tasksOne}>
          <strong>{plural(waiting.length, 'задание', 'задания', 'заданий')}</strong>
          {late > 0 && <span data-late>просрочено {late}</span>}
          <span className={styles.tasksTitle}>{first.title}</span>
          <span>{deadlineText(first, today)}</span>
        </Link>
      )}
      {data && first && size !== 'S' && (
        <FitList className={styles.list}>
          {waiting.map((task) => (
            <li key={task.id}>
              <span className={styles.when} data-late={groups?.overdue.includes(task) || undefined}>
                {task.deadline ? (
                  <>
                    <strong>{task.deadline.time ?? '–'}</strong>
                    <span>{dayTitle(task.deadline.date, today)}</span>
                  </>
                ) : (
                  <span>Без срока</span>
                )}
              </span>
              <span className={styles.what}>
                <span>{task.title}</span>
                <span>{courseOf(data, task)?.title}</span>
              </span>
            </li>
          ))}
        </FitList>
      )}
    </Card>
  );
}
