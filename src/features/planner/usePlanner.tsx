import { useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { Button, Dialog, showToast, type ToastOptions } from '@/design';
import { attempt, bringToday, draftOf, emptyDraft, moveTask, nudged, nudgeTask, setItemDone, type Nudge, type Placement, type Scope, type TaskDraft, type Top3Slot } from './actions';
import { AllCarried } from './CarriedList';
import { dayTitle } from './dates';
import { EventDialog } from './EventDialog';
import { taskKey, type EventItem, type PlanItem, type TaskItem } from './items';
import { NewTaskDialog } from './NewTaskDialog';
import type { DefaultDay } from './parse';
import { PlanList } from './PlanList';
import { TaskDialog } from './TaskDialog';
import { Top3Dialog } from './Top3Dialog';
import { useClock } from './usePlan';

type Opened =
  | { kind: 'add'; day: DefaultDay }
  | { kind: 'new'; draft: TaskDraft }
  | { kind: 'task'; item: TaskItem }
  | { kind: 'event'; item: EventItem }
  | { kind: 'more'; items: PlanItem[] }
  | { kind: 'top3'; slot: Top3Slot }
  | { kind: 'carried'; notice?: ToastOptions }
  | { kind: 'scope'; item: TaskItem; to: Placement; settle: (moved: Moved | null) => void };

/** Куда попало дело и под каким ключом его теперь искать. */
export interface Moved {
  key: string;
  place: Placement;
}

export interface Planner {
  /** Открытое окно: положи в разметку. */
  dialog: ReactNode;
  /** «Новое дело» одной строкой. `day`: куда встаёт дело, у которого день не назван. */
  quickAdd: (day: DefaultDay) => void;
  create: (draft: Partial<TaskDraft>) => void;
  open: (item: PlanItem) => void;
  more: (items: PlanItem[]) => void;
  pickTop3: (slot: Top3Slot) => void;
  /** Все дела прошлых дней. */
  showCarried: () => void;
  /** Дело прошлого дня на сегодня, с отменой. */
  bringToday: (item: TaskItem) => void;
  toggle: (item: PlanItem, done: boolean) => void;
  /** Перенос мышью и пальцем. `null`: отменили или не вышло. */
  move: (item: TaskItem, to: Placement) => Promise<Moved | null>;
  /** Перенос стрелками. */
  nudge: (item: TaskItem, by: Nudge) => Promise<Moved | null>;
}

/** Окна и действия, общие для «Сегодня» и «Недели». `around`: что видно на экране, для пересечений. */
export function usePlanner(around: readonly PlanItem[] = []): Planner {
  const [opened, setOpened] = useState<Opened | null>(null);
  const clock = useClock();
  const navigate = useNavigate();
  // В отдельном окне виджета форма не поместится: её открывает раздел «Неделя» в главном окне.
  const isWindow = useLocation().pathname === '/';
  const close = () => setOpened(null);
  const go = (query: Record<string, string>) => void navigate(`/week?${new URLSearchParams(query).toString()}`);

  const move = async (item: TaskItem, to: Placement): Promise<Moved | null> => {
    if (item.task.recurrence) return new Promise((settle) => setOpened({ kind: 'scope', item, to, settle }));
    const key = await attempt(() => moveTask(item, to));
    return key === null ? null : { key, place: to };
  };

  const open = (item: PlanItem) => {
    if (isWindow) go(item.kind === 'task' ? { date: item.date, task: item.task.id } : { date: item.date });
    else setOpened(item.kind === 'task' ? { kind: 'task', item } : { kind: 'event', item });
  };

  const settleScope = (scope: Scope | null) => {
    if (opened?.kind !== 'scope') return;
    const { item, to, settle } = opened;
    close();
    if (scope === null) return settle(null);
    void attempt(() => moveTask(item, to, scope)).then((key) => settle(key === null ? null : { key, place: to }));
  };

  const toggle = (item: PlanItem, done: boolean) => void attempt(() => setItemDone(item, done));
  const showCarried = () => setOpened({ kind: 'carried' });
  const toToday = async (item: TaskItem) => {
    const moved = await attempt(() => bringToday(item.task.id, clock.today, clock.minutes));
    if (!moved) return;
    const notice: ToastOptions = {
      text: `На сегодня${moved.place.startTime ? `, ${moved.place.startTime}` : ''}: ${item.title}`,
      action: { label: 'Отменить', onSelect: () => void attempt(moved.undo) },
    };
    // Общее сообщение осталось бы под открытым окном: отмену показывает само окно.
    if (opened?.kind === 'carried') setOpened({ kind: 'carried', notice });
    else showToast(notice);
  };
  const carrying = { open, toggle, showCarried, bringToday: (item: TaskItem) => void toToday(item) };

  const dialogs = (): ReactNode => {
    switch (opened?.kind) {
      case 'add':
        return <NewTaskDialog day={opened.day} onClose={close} />;
      case 'new':
        return <TaskDialog item={null} initial={opened.draft} onClose={close} />;
      case 'task':
        return <TaskDialog key={opened.item.key} item={opened.item} initial={draftOf(opened.item)} onClose={close} />;
      case 'event':
        return <EventDialog item={opened.item} around={around} onClose={close} />;
      case 'top3':
        return <Top3Dialog slot={opened.slot} onClose={close} />;
      case 'carried':
        return (
          <Dialog open onClose={close} title="С прошлых дней">
            <AllCarried today={clock.today} planner={carrying} notice={opened.notice} onUndone={showCarried} />
          </Dialog>
        );
      case 'more': {
        // Свежие данные: отметка в списке сразу видна.
        const keys = new Set(opened.items.map(({ key }) => key));
        return (
          <Dialog open onClose={close} title="В это же время">
            <PlanList items={around.filter(({ key }) => keys.has(key))} clock={clock} onOpen={open} />
          </Dialog>
        );
      }
      case 'scope':
        return (
          <Dialog
            open
            onClose={() => settleScope(null)}
            title="Дело повторяется"
            footer={
              <>
                <Button onClick={() => settleScope('following')}>Этот и следующие</Button>
                <Button variant="primary" onClick={() => settleScope('one')}>
                  Только этот раз
                </Button>
              </>
            }
          >
            <p>
              {opened.item.title}: {[opened.to.date && dayTitle(opened.to.date, clock.today), opened.to.startTime].filter(Boolean).join(', ')}. Что
              перенести?
            </p>
          </Dialog>
        );
      default:
        return null;
    }
  };

  return {
    dialog: dialogs(),
    quickAdd: (day) => (isWindow ? go({ add: 'quick', ...(day === null ? {} : { date: day }) }) : setOpened({ kind: 'add', day })),
    create: (draft) => {
      if (isWindow) go({ add: '1', ...(draft.date ? { date: draft.date } : {}), ...(draft.startTime ? { time: draft.startTime } : {}) });
      else setOpened({ kind: 'new', draft: { ...emptyDraft, ...draft } });
    },
    more: (items) => setOpened({ kind: 'more', items }),
    pickTop3: (slot) => (isWindow ? go({ top3: String(slot) }) : setOpened({ kind: 'top3', slot })),
    ...carrying,
    move,
    async nudge(item, by) {
      const { date, task } = item;
      if (task.recurrence) return move(item, nudged({ date, startTime: task.startTime, endTime: task.endTime }, by));
      const saved = await attempt(() => nudgeTask(task.id, by));
      return saved && { key: taskKey(saved.id, saved.date ?? ''), place: saved };
    },
  };
}
