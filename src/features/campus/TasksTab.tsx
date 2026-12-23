import { Archive, ChevronDown, CircleAlert, ClipboardList, ExternalLink as ExternalIcon, Infinity as NoLimit } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Button, EmptyState, Menu } from '@/design';
import { campusOrigin } from '@/platform';
import { campusNow, type IsoDate } from '@/lib/date';
import { useNow } from '@/lib/useNow';
import styles from './campus.module.css';
import {
  assignmentsOfTerm,
  assignmentState,
  courseOf,
  currentTerm,
  groupAssignments,
  isOverdue,
  type Assignment,
  type AssignmentsData,
} from './engine';
import { openLink } from './openLink';
import { PartCard } from './PartCard';
import { deadlineText, momentText, stateTitles } from './text';

/** `null`: период сайта, `all`: все. */
type TermChoice = string | null;

export function TasksTab() {
  return (
    <PartCard
      part="assignments"
      icon={ClipboardList}
      caption="Задания"
      isEmpty={({ assignments }) => assignments.length === 0}
      emptyTitle="Заданий нет"
      emptyText="Когда преподаватель выложит задание, оно появится здесь."
    >
      {(data) => <Tasks data={data} />}
    </PartCard>
  );
}

function Tasks({ data }: { data: AssignmentsData }) {
  const now = useNow();
  const { date: today } = campusNow(now);
  const [choice, setChoice] = useState<TermChoice>(null);
  const term = choice === 'all' ? null : (data.terms.find(({ id }) => id === choice) ?? currentTerm(data, today));
  const groups = groupAssignments(assignmentsOfTerm(data, term), now);
  const isClear = groups.overdue.length + groups.upcoming.length + groups.noDeadline.length === 0;
  const list = (items: readonly Assignment[]) => (
    <ul className={styles.rows}>
      {items.map((assignment) => (
        <Task key={assignment.id} assignment={assignment} data={data} now={now} today={today} />
      ))}
    </ul>
  );

  return (
    <>
      <div className={styles.toolbar}>
        {data.terms.length > 1 && (
          <Menu
            label="Период"
            items={[
              ...data.terms.map(({ id, title }) => ({ label: title, checked: term?.id === id, onSelect: () => setChoice(id) })),
              { label: 'Все периоды', checked: term === null, onSelect: () => setChoice('all') },
            ]}
            trigger={(props) => (
              <Button {...props}>
                {term?.title ?? 'Все периоды'}
                <ChevronDown size={16} aria-hidden />
              </Button>
            )}
          />
        )}
        <Button icon={ExternalIcon} onClick={() => void openLink(`${campusOrigin}/ru/assignments`)}>
          Открыть на сайте
        </Button>
      </div>
      <div className={styles.columns}>
        <div>
          {isClear && <EmptyState compact title="Несданных заданий нет" />}
          {groups.overdue.length > 0 && (
            <Group icon={<CircleAlert size={16} aria-hidden />} title="Просрочено" isLate>
              {list(groups.overdue)}
            </Group>
          )}
          {groups.upcoming.length > 0 && (
            <Group icon={<ClipboardList size={16} aria-hidden />} title="Скоро сдавать">
              {list(groups.upcoming)}
            </Group>
          )}
        </div>
        <div>
          {groups.noDeadline.length > 0 && (
            <Group icon={<NoLimit size={16} aria-hidden />} title="Без срока">
              {list(groups.noDeadline)}
            </Group>
          )}
          <Folded title="Сдано и закрыто" count={groups.rest.length}>
            {list(groups.rest)}
          </Folded>
          <Folded title="Не назначено вам" count={groups.notAssigned.length}>
            <p className={styles.note}>Эти задания выданы по списку, в котором тебя нет. Сдавать их, скорее всего, не нужно.</p>
            {list(groups.notAssigned)}
          </Folded>
        </div>
      </div>
    </>
  );
}

const Group = ({ icon, title, isLate, children }: { icon: ReactNode; title: string; isLate?: boolean; children: ReactNode }) => (
  <section className={styles.group}>
    <h3 data-late={isLate || undefined}>
      {icon}
      {title}
    </h3>
    {children}
  </section>
);

const Folded = ({ title, count, children }: { title: string; count: number; children: ReactNode }) =>
  count > 0 && (
    <details className={styles.folded}>
      <summary>
        <Archive size={16} aria-hidden />
        {title}
        <span>{count}</span>
        <ChevronDown size={16} aria-hidden />
      </summary>
      {children}
    </details>
  );

function Task({ assignment, data, now, today }: { assignment: Assignment; data: AssignmentsData; now: Date; today: IsoDate }) {
  const { title, availableFrom, lockReasons, returnComment, hasPriorAttempt } = assignment;
  const state = assignmentState(assignment, now);
  const isWaiting = availableFrom !== null && availableFrom.at > now.getTime();
  const details = [
    isWaiting && `Откроется: ${momentText(availableFrom, today).toLowerCase()}`,
    state !== 'not-assigned' && lockReasons.map(({ text }) => text).filter(Boolean).join('. '),
    returnComment && `Комментарий: ${returnComment}`,
    hasPriorAttempt && state !== 'graded' && 'Уже была попытка',
    state === 'unclear' && 'Сведения дошли не полностью, проверь на сайте',
  ].filter(Boolean);
  const course = courseOf(data, assignment)?.title;

  return (
    <li className={styles.task} data-state={isOverdue(assignment, now) ? 'late' : state}>
      <span className={styles.taskText}>
        <strong>{title}</strong>
        {course && <span>{course}</span>}
        {details.map((text) => (
          <span key={text as string}>{text}</span>
        ))}
      </span>
      <span className={styles.taskSide}>
        <span>{deadlineText(assignment, today)}</span>
        <span className={styles.badge}>{stateTitles[state]}</span>
      </span>
    </li>
  );
}

