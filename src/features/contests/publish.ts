import { externalEvents, externalEventSchema, repos, type ExternalEvent, type ExternalEventInput } from '@/data';
import { campusNow } from '@/lib/date';
import { listCache } from './cache';
import { dueDate, type FoundContest } from './engine';
import { matchMarks } from './match';

/** Заменяется всё сразу: других строк у конкурсов нет, и событие не может оказаться вне диапазона. */
const range = { from: '0000-01-01', to: '9999-12-31' };
const kinds = ['deadline', 'other'] as const;

type Dates = Pick<ExternalEvent, 'externalId' | 'kind' | 'title' | 'date' | 'online' | 'url' | 'status'>;

/** Негодное событие пропускается, негодная ссылка убирается: остальные сроки от этого не страдают. */
export function keepValid(items: readonly Dates[]): ExternalEventInput[] {
  const valid = new Map<string, ExternalEventInput>();
  for (const item of items) {
    if (valid.has(item.externalId)) continue;
    const good = [item, { ...item, url: null }].find(
      (candidate) =>
        externalEventSchema.safeParse({ ...candidate, id: 'проверка', source: 'contests', updatedAt: 0 }).success,
    );
    if (good) valid.set(good.externalId, good);
  }
  return [...valid.values()];
}

const sameKey = (event: ExternalEventInput) =>
  JSON.stringify([event.externalId, event.kind, event.title, event.date, event.online, event.url, event.status]);

async function publish(): Promise<void> {
  const { date: today } = campusNow();
  const list = await listCache.read();
  const marks = await repos.contestMarks.list();
  const { byEvent, lost } = matchMarks(list?.events ?? [], marks);

  const items: Dates[] = [];
  const add = (group: readonly { id: string; status: string; createdAt: number }[], event: Pick<FoundContest, 'title' | 'url' | 'deadline'> & Partial<FoundContest>) => {
    const status = group[0]?.status;
    if (status !== 'saved' && status !== 'applied') return;
    const { title, url, deadline, start = null, end = null, geo } = event;
    const date = deadline ?? dueDate({ deadline, start, end }, today);
    if (!date) return;
    const [first] = [...group].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
    items.push({
      // Вид в id: у события без срока подачи он может появиться позже, а вид строки менять нельзя.
      externalId: `${deadline ? 'deadline' : 'start'}:${first?.id}`,
      kind: deadline ? 'deadline' : 'other',
      title,
      date,
      online: geo === 'online',
      url,
      status,
    });
  };
  byEvent.forEach((group, event) => add(group, event));
  for (const group of lost) if (group[0]) add(group, group[0]);

  const next = keepValid(items);
  const current = await externalEvents.list({ ...range, sources: ['contests'] });
  const changed = JSON.stringify(current.map(sameKey).sort()) !== JSON.stringify(next.map(sameKey).sort());
  if (changed) await externalEvents.replaceRange('contests', { ...range, kinds }, next);
}

let running: Promise<void> | null = null;
let again = false;

/** Сроки сохранённых и поданных для «Сегодня» и «Недели». Частые вызовы сливаются, ошибка не мешает разделу. */
export function publishDates(): Promise<void> {
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    do {
      again = false;
      try {
        await publish();
      } catch (error) {
        console.error('Сроки конкурсов не попали в план', error);
      }
    } while (again);
    running = null;
  })();
  return running;
}
