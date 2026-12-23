import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { repos, useLive } from '@/data';
import { Button, Card, IconButton, PageHeader } from '@/design';
import { cx } from '@/lib/cx';
import { addDays, formatDayMonth, formatWeekday, formatWeekdayShort, parseIsoDate, startOfWeek, weekDates, type IsoDate } from '@/lib/date';
import { useIsPhone } from '@/lib/useMediaQuery';
import { draftOf, emptyDraft, type Top3Slot } from '../planner/actions';
import { rangeTitle } from '../planner/dates';
import { taskItem } from '../planner/items';
import { TaskDialog } from '../planner/TaskDialog';
import { TimeGrid } from '../planner/TimeGrid';
import { Top3Dialog } from '../planner/Top3Dialog';
import { useClock, usePlan } from '../planner/usePlan';
import { usePlanner } from '../planner/usePlanner';
import styles from './WeekPage.module.css';

/** Сколько дней видно на телефоне сразу. */
const phoneDays = 3;

const isDate = (value: string | null): value is IsoDate => value !== null && /^\d{4}-\d{2}-\d{2}$/.test(value) && addDays(value, 0) === value;

export default function WeekPage() {
  const clock = useClock();
  const { today } = clock;
  const isPhone = useIsPhone();
  const [params, setParams] = useSearchParams();
  const asked = params.get('date');
  /** `null`: день, с которого просили открыть, или сегодня. */
  const [chosen, setChosen] = useState<IsoDate | null>(null);
  const day = chosen ?? (isDate(asked) ? asked : today);

  const week = weekDates(day);
  const [first = day, last = day] = [week[0], week[6]];
  const start = isPhone ? Math.min(week.indexOf(day), week.length - phoneDays) : 0;
  const visible = isPhone ? week.slice(start, start + phoneDays) : week;

  const plan = usePlan(week);
  const planner = usePlanner(plan);
  const visibleKey = visible.join();
  const columns = useMemo(
    () => visibleKey.split(',').map((date) => ({ date, items: (plan ?? []).filter((item) => item.date === date) })),
    [plan, visibleKey],
  );
  const busyDays = new Set(plan?.map(({ date }) => date));

  /** Дело ушло на другой день: показываем этот день. */
  const follow = (date: IsoDate) => {
    if (!visible.includes(date)) setChosen(date);
  };

  return (
    <div className={styles.page}>
      <PageHeader
        title="Неделя"
        text={`${rangeTitle(first, last, today)}${clock.isAway ? '. Пары и сроки показаны по времени Алматы' : ''}`}
        actions={
          <>
            <IconButton icon={ChevronLeft} label="Прошлая неделя" onClick={() => setChosen(addDays(startOfWeek(day), -7))} />
            <Button onClick={() => setChosen(today)}>Сегодня</Button>
            <IconButton icon={ChevronRight} label="Следующая неделя" onClick={() => setChosen(addDays(startOfWeek(day), 7))} />
            <Button variant="primary" icon={Plus} onClick={planner.quickAdd}>
              Добавить
            </Button>
          </>
        }
      />
      <Card className={styles.card}>
        {isPhone && (
          <div className={styles.strip} role="group" aria-label="Дни недели">
            {week.map((date) => (
              <button
                key={date}
                type="button"
                data-drop-day={date}
                className={cx(visible.includes(date) && styles.visible, date === today && styles.today)}
                aria-pressed={visible.includes(date)}
                onClick={() => setChosen(date)}
              >
                <span aria-hidden>{formatWeekdayShort(parseIsoDate(date))}</span>
                <strong aria-hidden>{parseIsoDate(date).getDate()}</strong>
                <span className="visually-hidden">{`${formatWeekday(parseIsoDate(date))}, ${formatDayMonth(parseIsoDate(date))}`}</span>
                <i data-busy={busyDays.has(date) || undefined} />
              </button>
            ))}
          </div>
        )}
        {plan?.length === 0 && <p className={styles.empty}>Неделя свободна. Нажми на час, чтобы добавить дело.</p>}
        <TimeGrid
          label="Сетка недели по часам"
          columns={columns}
          clock={clock}
          planner={planner}
          withHead
          maxLanes={isPhone ? 2 : 3}
          compact={isPhone}
          onMoved={follow}
        />
      </Card>
      {planner.dialog}
      <LinkedDialog
        params={params}
        onClose={() => {
          setChosen(day);
          setParams({}, { replace: true });
        }}
      />
    </div>
  );
}

/** Форма, которую попросил открыть виджет из отдельного окна: `/week?task=…`, `?add=1`, `?top3=2`. */
function LinkedDialog({ params, onClose }: { params: URLSearchParams; onClose: () => void }) {
  const taskId = params.get('task');
  const date = params.get('date');
  const time = params.get('time');
  const slot = Number(params.get('top3'));
  const task = useLive(async () => (taskId ? repos.tasks.get(taskId) : undefined), [taskId]);

  if (slot === 1 || slot === 2 || slot === 3) return <Top3Dialog slot={slot satisfies Top3Slot} onClose={onClose} />;
  if (params.has('add')) {
    const startTime = isDate(date) && time && /^([01]\d|2[0-3]):[0-5]\d$/.test(time) ? time : null;
    return <TaskDialog item={null} initial={{ ...emptyDraft, date: isDate(date) ? date : null, startTime }} onClose={onClose} />;
  }
  if (!task || task.id !== taskId || task.deletedAt !== null) return null;
  const item = taskItem(task, isDate(date) ? date : (task.date ?? ''));
  return <TaskDialog key={item.key} item={item} initial={draftOf(item)} onClose={onClose} />;
}
