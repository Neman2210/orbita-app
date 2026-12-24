import { formatDateTime } from '@/lib/date';
import { plural } from './plural';
import { problemText } from './protocol';
import type { RuntimeState } from './runtime';
import type { Account, LastRun, Queue } from './state';

export interface StatusInput {
  runtime: RuntimeState;
  account: Account | null;
  lastRun: LastRun;
  queue: Queue;
  isOnline: boolean;
}

export interface StatusView {
  tone: 'off' | 'good' | 'busy' | 'waiting' | 'bad';
  title: string;
  /** Подробности и что сделать. */
  notes: string[];
}

const records = (count: number) => `${count} ${plural(count, 'запись', 'записи', 'записей')}`;

/** Что происходит с синхронизацией, словами. */
export function describeStatus({ runtime, account, lastRun, queue, isOnline }: StatusInput): StatusView {
  if (!account) {
    return { tone: 'off', title: 'Не подключено', notes: ['Всё хранится только на этом устройстве.'] };
  }
  const notes: string[] = [];
  const last = lastRun.at === null ? null : `Последний раз синхронизировано ${formatDateTime(lastRun.at)}.`;
  if (queue.waiting > 0) notes.push(`${plural(queue.waiting, 'Ждёт', 'Ждут', 'Ждут')} отправки: ${records(queue.waiting)}.`);
  if (queue.rejected > 0) {
    notes.push(`Не ${plural(queue.rejected, 'отправлена', 'отправлены', 'отправлено')} ${records(queue.rejected)}: ${queue.rejectedWhy ?? ''}. Попробую ещё раз позже.`);
  }
  if (queue.outdated > 0) {
    notes.push(`${plural(queue.outdated, 'Ждёт', 'Ждут', 'Ждут')} обновления приложения: ${records(queue.outdated)}. Обнови «Орбиту» на этом устройстве, данные не пропадут.`);
  }

  if (runtime.session === 'starting') return { tone: 'busy', title: 'Проверяю вход', notes };
  if (runtime.session === 'out') {
    return {
      tone: 'bad',
      title: 'Нужно войти снова',
      notes: [`Данные ${account.email || 'прежней учётной записи'} остались на устройстве, правки копятся и уйдут после входа.`, ...notes],
    };
  }
  if (runtime.isRunning) return { tone: 'busy', title: 'Синхронизирую', notes };
  if (!isOnline || lastRun.problem === 'offline') {
    const why = isOnline ? ['Если интернет есть, открой проект на supabase.com: без обращений он засыпает.'] : [];
    return {
      tone: 'waiting',
      title: isOnline ? 'Нет связи с сервером' : 'Нет сети',
      notes: ['Правки сохраняются здесь и отправятся, когда связь вернётся.', ...why, ...(last ? [last] : []), ...notes],
    };
  }
  if (lastRun.problem) {
    return { tone: 'bad', title: 'Не получилось синхронизировать', notes: [problemText[lastRun.problem], ...(last ? [last] : []), ...notes] };
  }
  if (lastRun.at === null) return { tone: 'busy', title: 'Готовлю первую синхронизацию', notes };
  const isClean = queue.waiting + queue.rejected + queue.outdated === 0;
  return { tone: isClean ? 'good' : 'waiting', title: `Синхронизировано ${formatDateTime(lastRun.at)}`, notes };
}
