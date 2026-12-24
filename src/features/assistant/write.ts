import { atomically, byOrder, newId, orderBetween, repos } from '@/data';
import { loadAddItem } from '@/features/launcher';
import { createTask, describeRecurrence, emptyDraft } from '@/features/planner';
import type { IsoDate } from '@/lib/date';
import { dayWords } from './draft';
import type { Action } from './schema';

export interface Added {
  table: 'tasks' | 'notes' | 'goals' | 'habits' | 'projects' | 'launcherItems';
  id: string;
  title: string;
  /** Раздел и подробности: «Неделя: понедельник, 28 декабря, 09:00–10:00». */
  place: string;
  details: string;
  path: string;
}

type Task = Extract<Action, { kind: 'task' }>;

function whenWords({ date, startTime, endTime, recurrence }: Task, today: IsoDate): string {
  if (date === null) return 'без даты';
  const time = startTime ? `${startTime}–${endTime ?? ''}` : 'без времени';
  return [dayWords(date, today), time, recurrence && describeRecurrence({ date, recurrence }, today)].filter(Boolean).join(', ');
}

const paragraph = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
/** Короткая заметка это заголовок. У длинной заголовок из первых слов, а весь текст внутри. */
function noteFields(text: string) {
  const lines = text.split(/\n+/).map((line) => line.trim()).filter(Boolean);
  if (lines.length === 1 && text.length <= 80) return { title: text };
  const first = lines[0] ?? '';
  const title = first.length <= 80 ? first : `${first.slice(0, 80).replace(/\s+\S*$/, '')}…`;
  return { title, content: { type: 'doc', content: lines.map(paragraph) }, plainText: lines.join('\n') };
}

async function addOne(action: Action, today: IsoDate, addItem: Awaited<ReturnType<typeof loadAddItem>> | null): Promise<Added> {
  switch (action.kind) {
    case 'task': {
      const { title, date, startTime, endTime, recurrence } = action;
      const task = await createTask({ ...emptyDraft, title, date, startTime, endTime, recurrence });
      const isThought = task.date === null;
      // Дата серии это её первый повтор: показываем то, что записалось.
      const details = whenWords({ ...action, date: task.date }, today);
      return { table: 'tasks', id: task.id, title, place: isThought ? 'Мысли' : 'Неделя', details, path: isThought ? '/today' : `/week?date=${task.date ?? ''}` };
    }
    case 'note': {
      const folder = action.folderId === null ? undefined : await repos.folders.get(action.folderId);
      const folderId = folder?.deletedAt === null ? folder.id : null;
      const note = await repos.notes.create({ ...noteFields(action.text), folderId, order: Date.now() });
      return { table: 'notes', id: note.id, title: note.title, place: 'Заметки', details: folderId ? `папка «${folder?.name ?? ''}»` : 'без папки', path: `/notes/${note.id}` };
    }
    case 'goal': {
      const { title, year, target, unit } = action;
      const goal = await repos.goals.create({ title, year, target, unit, order: Date.now() });
      return { table: 'goals', id: goal.id, title, place: 'Цели', details: [`на ${year} год`, target !== null && `${target} ${unit}`.trim()].filter(Boolean).join(', '), path: '/goals' };
    }
    case 'habit': {
      const { title, weekdays, timesPerDay } = action;
      const habit = await repos.habits.create({ title, weekdays: [...new Set(weekdays)].sort((a, b) => a - b), targetPerDay: timesPerDay, order: Date.now() });
      const days = describeRecurrence({ date: today, recurrence: { freq: 'weekly', interval: 1, weekdays: habit.weekdays, until: null } }, today);
      return { table: 'habits', id: habit.id, title, place: 'Привычки', details: timesPerDay > 1 ? `${days}, ${timesPerDay} раз(а) в день` : days, path: '/goals' };
    }
    case 'project': {
      const last = (await repos.projects.list({ sort: byOrder })).at(-1);
      const project = await repos.projects.create({ title: action.title, order: orderBetween(last?.order, undefined) });
      return { table: 'projects', id: project.id, title: project.title, place: 'Проекты', details: 'новый проект', path: '/projects' };
    }
    case 'link': {
      const id = newId();
      if (!addItem) throw new Error('Раздел «Запуск» не загружен');
      await addItem(id, { kind: 'url', title: action.title, url: action.url });
      return { table: 'launcherItems', id, title: action.title, place: 'Запуск', details: new URL(action.url).hostname, path: '/launcher' };
    }
  }
}

/** Все записи одной фразы: или все, или ни одной. */
export async function save(actions: readonly Action[], today: IsoDate): Promise<Added[]> {
  // Чужой модуль грузится до транзакции: ожидание внутри закрыло бы её.
  const addItem = actions.some(({ kind }) => kind === 'link') ? await loadAddItem() : null;
  return atomically(async () => {
    const added: Added[] = [];
    for (const action of actions) added.push(await addOne(action, today, addItem));
    return added;
  });
}

export const undo = (added: readonly Added[]): Promise<void> =>
  atomically(async () => {
    for (const { table, id } of added) await repos[table].softDelete(id);
  });
