import { atomically, contestMarkId, RecordOutdatedError, repos, type ContestMark } from '@/data';
import { showToast } from '@/design';
import { hiddenFromCache } from './cache';
import { aliasesOf, isNextEdition, markKeyOf, newestFirst, notesOf, uniteAliases, type Marked } from './match';
import { publishDates } from './publish';

export type MarkStatus = ContestMark['status'];

const failure = (error: unknown) =>
  showToast({
    tone: 'danger',
    text:
      error instanceof RecordOutdatedError
        ? 'Отметку изменила более новая версия «Орбиты». Обнови приложение на этом устройстве.'
        : 'Не удалось сохранить отметку. Попробуй ещё раз.',
  });

async function guarded(action: () => Promise<void>): Promise<void> {
  try {
    await action();
  } catch (error) {
    failure(error);
    return;
  }
  await publishDates();
}

/** Ставит, меняет или снимает (`null`) отметку. `marks`: все отметки этого события. Возвращает отмену. */
async function write(
  event: Marked,
  marks: readonly ContestMark[],
  status: MarkStatus | null,
  note?: string,
): Promise<() => Promise<void>> {
  const id = contestMarkId(markKeyOf(event));
  return atomically(async () => {
    const before: ContestMark[] = [];
    for (const { id: markId } of marks) {
      const mark = await repos.contestMarks.get(markId);
      if (mark && mark.deletedAt === null) before.push(mark);
    }
    // Под этим же id может лежать отметка, которой экран не показал: только что поставленная или прошлогодняя.
    const same = await repos.contestMarks.get(id);
    const unseen = same && same.deletedAt === null && before.every((mark) => mark.id !== id) ? same : null;
    const lastYear = unseen && isNextEdition(event, unseen) ? unseen : null;
    if (unseen && !lastYear) before.push(unseen);
    before.sort(newestFirst);
    const [main, ...rest] = before;

    const { title, url, source } = event;
    const copy = {
      title,
      url,
      source,
      deadline: event.deadline ?? main?.deadline ?? null,
      start: event.start ?? main?.start ?? null,
      // `marks` с экрана знают и то, что нашло это устройство: теперь об этом узнают остальные.
      aliases: uniteAliases(aliasesOf(event), ...before.map(ownAliases), ...marks.map((mark) => mark.aliases)),
    };
    if (status === null) {
      for (const mark of before) await repos.contestMarks.softDelete(mark.id);
    } else if (main) {
      await repos.contestMarks.update(main.id, { ...copy, status, note: note ?? notesOf(before) });
      for (const mark of rest) await repos.contestMarks.softDelete(mark.id);
    } else {
      await repos.contestMarks.upsert(id, { ...copy, eventKey: markKeyOf(event), status, note: note ?? '' });
    }
    return () =>
      atomically(async () => {
        if (!main && !lastYear && status !== null) await repos.contestMarks.softDelete(id);
        for (const old of lastYear ? [...before, lastYear] : before) {
          await repos.contestMarks.restore(old.id);
          await repos.contestMarks.update(old.id, {
            status: old.status,
            note: old.note,
            title: old.title,
            url: old.url,
            source: old.source,
            deadline: old.deadline,
            start: old.start,
          });
        }
      });
  });
}

const ownAliases = ({ eventKey, url, aliases }: ContestMark) => [{ key: eventKey, url }, ...aliases];

/** Скрытое потом вернётся с прежней отметкой. Это помнит только устройство, на котором скрыли. */
async function rememberHidden(event: Marked, marks: readonly ContestMark[]): Promise<void> {
  const [main] = marks;
  if (main?.status === 'hidden') return;
  const { [contestMarkId(markKeyOf(event))]: _old, ...known } = (await hiddenFromCache.read()) ?? {};
  void _old;
  await hiddenFromCache.write(main ? { ...known, [main.id]: main.status } : known);
}

/** Возвращает скрытое: заявку заявкой, сохранённое сохранённым, остальное без отметки. */
export async function unhide(event: Marked, marks: readonly ContestMark[]): Promise<void> {
  const known = await hiddenFromCache.read();
  const before = marks.map(({ id }) => known?.[id]).find(Boolean);
  await setStatus(event, marks, before ?? (notesOf(marks) ? 'saved' : null));
}

const messages: Record<MarkStatus, string> = {
  saved: 'Сохранено',
  applied: 'Отмечено: заявка подана',
  hidden: 'Скрыто из списка',
};

export const setStatus = (event: Marked, marks: readonly ContestMark[], status: MarkStatus | null): Promise<void> =>
  guarded(async () => {
    if (status === 'hidden') await rememberHidden(event, marks);
    const undo = await write(event, marks, status);
    showToast({
      text: marks[0]?.status === 'hidden' ? 'Возвращено в список' : status ? messages[status] : 'Отметка снята',
      action: { label: 'Отменить', onSelect: () => void guarded(undo) },
    });
  });

export const setNote = (event: Marked, marks: readonly ContestMark[], note: string): Promise<void> =>
  guarded(async () => {
    await write(event, marks, marks[0]?.status ?? 'saved', note.trim());
  });
