import { externalEvents, externalEventSchema, repos, type ContestMark, type ExternalEvent, type ExternalEventInput } from '@/data';
import { campusNow } from '@/lib/date';
import { aliasCache, listCache, type Aliases } from './cache';
import { dueDate, type FoundContest } from './engine';
import { aliasesOf, isDirect, matchMarks, uniteAliases, withLearned, withMarkDates } from './match';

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

/**
 * Запоминает другие источники отмеченных событий только на этом устройстве. Запись в саму отметку ушла бы
 * на сервер после каждого поиска, и устройства с разными находками переписывали бы её по очереди.
 * Учимся только у событий, которые отметка узнаёт сама: иначе по цепочке склеек она дошла бы до чужого.
 */
async function learn(
  byEvent: ReadonlyMap<FoundContest, ContestMark[]>,
  marks: readonly ContestMark[],
  before: Record<string, Aliases> | null,
): Promise<void> {
  const ids = new Set(marks.map(({ id }) => id));
  const next = Object.fromEntries(Object.entries(before ?? {}).filter(([id]) => ids.has(id)));
  byEvent.forEach((group, event) => {
    for (const mark of group) {
      if (isDirect(event, mark)) next[mark.id] = uniteAliases(next[mark.id] ?? [], aliasesOf(event));
    }
  });
  if (JSON.stringify(next) !== JSON.stringify(before ?? {})) await aliasCache.write(next);
}

async function publish(): Promise<void> {
  const { date: today } = campusNow();
  const list = await listCache.read();
  const learned = await aliasCache.read();
  const marks = withLearned(await repos.contestMarks.list(), learned);
  const { byEvent, lost } = matchMarks(list?.events ?? [], marks);
  await learn(byEvent, marks, learned);

  const items: Dates[] = [];
  const add = (group: readonly ContestMark[], event: Pick<FoundContest, 'title' | 'url' | 'deadline' | 'start' | 'end'>, online: boolean) => {
    const status = group[0]?.status;
    if (status !== 'saved' && status !== 'applied') return;
    const { title, url, deadline } = event;
    const date = dueDate(event, today);
    if (!date) return;
    const [first] = [...group].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
    items.push({
      // Вид в id: у события без срока подачи он может появиться позже, а вид строки менять нельзя.
      externalId: `${deadline ? 'deadline' : 'start'}:${first?.id}`,
      kind: deadline ? 'deadline' : 'other',
      title,
      date,
      online,
      url,
      status,
    });
  };
  byEvent.forEach((group, event) => add(group, withMarkDates(event, group, today), event.geo === 'online'));
  // Конец события отметка не помнит: прошедшее начало остаётся на своём дне.
  for (const group of lost) if (group[0]) add(group, { ...group[0], end: group[0].start }, false);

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
