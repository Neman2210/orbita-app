import { atomically, contestMarkId, RecordOutdatedError, repos, type ContestMark } from '@/data';
import { showToast } from '@/design';
import { markKeyOf, newestFirst, type Marked } from './match';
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

/** Ставит, меняет или снимает (`null`) отметку. `marks`: все отметки этого события. */
async function write(
  event: Marked,
  marks: readonly ContestMark[],
  status: MarkStatus | null,
  note?: string,
): Promise<() => Promise<void>> {
  const id = contestMarkId(markKeyOf(event));
  return atomically(async () => {
    const before: ContestMark[] = [];
    for (const markId of new Set([...marks.map((mark) => mark.id), id])) {
      const mark = await repos.contestMarks.get(markId);
      if (mark && mark.deletedAt === null) before.push(mark);
    }
    before.sort(newestFirst);
    const [main, ...rest] = before;
    const { title, url, source } = event;
    const copy = { title, url, source, deadline: event.deadline ?? main?.deadline ?? null };
    if (status === null) {
      for (const mark of before) await repos.contestMarks.softDelete(mark.id);
    } else if (main) {
      const text = note ?? before.map((mark) => mark.note).find(Boolean) ?? '';
      await repos.contestMarks.update(main.id, { ...copy, status, note: text });
      for (const mark of rest) await repos.contestMarks.softDelete(mark.id);
    } else {
      await repos.contestMarks.upsert(id, { ...copy, eventKey: markKeyOf(event), status, note: note ?? '' });
    }
    return () =>
      atomically(async () => {
        if (!main && status !== null) await repos.contestMarks.softDelete(id);
        for (const { id: markId, status: old, note: text } of before) {
          await repos.contestMarks.restore(markId);
          await repos.contestMarks.update(markId, { status: old, note: text });
        }
      });
  });
}

const messages: Record<MarkStatus, string> = {
  saved: 'Сохранено',
  applied: 'Отмечено: заявка подана',
  hidden: 'Скрыто из списка',
};

export const setStatus = (event: Marked, marks: readonly ContestMark[], status: MarkStatus | null): Promise<void> =>
  guarded(async () => {
    const undo = await write(event, marks, status);
    showToast({
      text: status ? messages[status] : marks[0]?.status === 'hidden' ? 'Возвращено в список' : 'Отметка снята',
      action: { label: 'Отменить', onSelect: () => void guarded(undo) },
    });
  });

export const setNote = (event: Marked, marks: readonly ContestMark[], note: string): Promise<void> =>
  guarded(async () => {
    await write(event, marks, marks[0]?.status ?? 'saved', note.trim());
  });
