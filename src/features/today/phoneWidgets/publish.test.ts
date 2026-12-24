import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { repos } from '@/data';
import { toIsoDate } from '@/lib/date';
import type { ActionResult } from '@/platform';
import { startPublishing } from './publish';
import type { Snapshot } from './snapshot';

const pause = 60;
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
const publish = vi.fn<(snapshot: string) => Promise<ActionResult>>();
const showsNotes = vi.fn<() => Promise<boolean>>();
const last = () => JSON.parse(publish.mock.lastCall?.[0] ?? '{}') as Snapshot;
const setVisible = (state: DocumentVisibilityState) => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: state });
  document.dispatchEvent(new Event('visibilitychange'));
};

let stop = () => {};

beforeEach(() => {
  publish.mockReset().mockResolvedValue({ ok: true });
  showsNotes.mockReset().mockResolvedValue(false);
});

afterEach(async () => {
  stop();
  Reflect.deleteProperty(document, 'visibilityState');
  for (const { id } of await repos.tasks.list()) await repos.tasks.softDelete(id);
  for (const { id } of await repos.notes.list()) await repos.notes.softDelete(id);
});

it('при запуске снимок уходит всегда, без изменений записей больше нет', async () => {
  stop = startPublishing({ publish, showsNotes }, pause);
  await vi.waitFor(() => expect(publish).toHaveBeenCalledOnce());
  expect(last()).toMatchObject({ version: 1, tasks: [], campus: false });
  // Виджета с заметками нет: их текст никуда не уходит и новой записи не вызывает.
  await repos.notes.create({ title: 'Заметка' });
  setVisible('hidden');
  setVisible('visible');
  await wait(pause * 3);
  expect(publish).toHaveBeenCalledOnce();
});

it('правки подряд сливаются, удалённое уходит из снимка', async () => {
  stop = startPublishing({ publish, showsNotes }, pause);
  await vi.waitFor(() => expect(publish).toHaveBeenCalledOnce());
  const ids: string[] = [];
  for (let index = 0; index < 8; index++) ids.push((await repos.tasks.create({ title: `Дело ${index}`, date: toIsoDate(new Date()) })).id);
  await vi.waitFor(() => expect(last().tasks).toHaveLength(8));
  expect(publish.mock.calls.length).toBeLessThan(6);
  for (const id of ids) await repos.tasks.softDelete(id);
  await vi.waitFor(() => expect(last().tasks).toEqual([]));
});

it('уход в фон не ждёт паузы', async () => {
  stop = startPublishing({ publish, showsNotes }, 60_000);
  await vi.waitFor(() => expect(publish).toHaveBeenCalledOnce());
  await repos.tasks.create({ title: 'Срочное', date: toIsoDate(new Date()) });
  await wait(100);
  expect(publish).toHaveBeenCalledOnce();
  setVisible('hidden');
  await vi.waitFor(() => expect(last().tasks).toHaveLength(1));
});

it('неудачная запись повторяется при возвращении', async () => {
  const report = vi.spyOn(console, 'error').mockReturnValue(undefined);
  publish.mockResolvedValueOnce({ ok: false, reason: 'failed', message: '' });
  stop = startPublishing({ publish, showsNotes }, pause);
  await vi.waitFor(() => expect(publish).toHaveBeenCalledOnce());
  await wait(pause * 2);
  expect(publish).toHaveBeenCalledOnce();
  setVisible('visible');
  await vi.waitFor(() => expect(publish).toHaveBeenCalledTimes(2));
  expect(report).toHaveBeenCalledOnce();
  report.mockRestore();
});

it('в фоне пауза не действует: правка, дошедшая после ухода, пишется сразу', async () => {
  stop = startPublishing({ publish, showsNotes }, 60_000);
  await vi.waitFor(() => expect(publish).toHaveBeenCalledOnce());
  setVisible('hidden');
  await repos.tasks.create({ title: 'Последняя правка', date: toIsoDate(new Date()) });
  await vi.waitFor(() => expect(last().tasks).toHaveLength(1));
});

it('после ошибки чтения базы пробует снова сам', async () => {
  const report = vi.spyOn(console, 'error').mockReturnValue(undefined);
  const list = vi.spyOn(repos.tasks, 'list').mockRejectedValueOnce(new Error('база занята'));
  stop = startPublishing({ publish, showsNotes }, pause);
  await vi.waitFor(() => expect(report).toHaveBeenCalledOnce());
  expect(publish).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(publish).toHaveBeenCalledOnce());
  list.mockRestore();
  report.mockRestore();
});

it('после ошибки чтения базы пробует снова при возвращении, не дожидаясь паузы', async () => {
  const report = vi.spyOn(console, 'error').mockReturnValue(undefined);
  const list = vi.spyOn(repos.tasks, 'list').mockRejectedValueOnce(new Error('база занята'));
  stop = startPublishing({ publish, showsNotes }, 60_000);
  await vi.waitFor(() => expect(report).toHaveBeenCalledOnce());
  setVisible('visible');
  await vi.waitFor(() => expect(publish).toHaveBeenCalledOnce());
  list.mockRestore();
  report.mockRestore();
});

it('виджет с заметками поставили и убрали: снимок узнаёт об этом при возвращении', async () => {
  const note = await repos.notes.create({ title: 'Заметка', plainText: 'текст' });
  stop = startPublishing({ publish, showsNotes }, pause);
  await vi.waitFor(() => expect(publish).toHaveBeenCalledOnce());
  expect(last()).not.toHaveProperty('notes');
  showsNotes.mockResolvedValue(true);
  setVisible('visible');
  await vi.waitFor(() => expect(last()).toMatchObject({ noteCount: 1, notes: [{ id: note.id, title: 'Заметка', text: 'текст' }] }));
  // Правка и корзина обновляют виджет сразу.
  await repos.notes.update(note.id, { title: 'Правка' });
  await vi.waitFor(() => expect(last().notes?.[0]?.title).toBe('Правка'));
  await repos.notes.update(note.id, { trashedAt: Date.now() });
  await vi.waitFor(() => expect(last()).toMatchObject({ noteCount: 0, notes: [] }));
  showsNotes.mockResolvedValue(false);
  setVisible('visible');
  await vi.waitFor(() => expect(last()).not.toHaveProperty('notes'));
});

it('поздний ответ системы принимается, но только на последний вопрос', async () => {
  await repos.notes.create({ title: 'Заметка' });
  const answers: ((shown: boolean) => void)[] = [];
  showsNotes.mockImplementation(() => new Promise((done) => answers.push(done)));
  stop = startPublishing({ publish, showsNotes }, pause);
  await vi.waitFor(() => expect(publish).toHaveBeenCalledOnce(), { timeout: 3_000 });
  expect(last()).not.toHaveProperty('notes');
  answers[0]?.(true);
  await vi.waitFor(() => expect(last().notes).toHaveLength(1));
  // Вопрос без ответа, за ним новый: виджет уже снят, и старое «стоит» ничего не меняет.
  setVisible('visible');
  setVisible('visible');
  answers[2]?.(false);
  await vi.waitFor(() => expect(last()).not.toHaveProperty('notes'));
  answers[1]?.(true);
  await wait(pause * 3);
  expect(last()).not.toHaveProperty('notes');
});

it('система не ответила, какие виджеты стоят: снимок уходит, прежний ответ в силе', async () => {
  await repos.notes.create({ title: 'Заметка' });
  showsNotes.mockResolvedValue(true);
  stop = startPublishing({ publish, showsNotes }, pause);
  await vi.waitFor(() => expect(last().notes).toHaveLength(1));
  showsNotes.mockRejectedValue(new Error('failed'));
  setVisible('visible');
  await repos.tasks.create({ title: 'Дело', date: toIsoDate(new Date()) });
  await vi.waitFor(() => expect(last().tasks).toHaveLength(1));
  expect(last().notes).toHaveLength(1);
  stop();
  // Молчит совсем: дальше секунды не ждём.
  publish.mockClear();
  showsNotes.mockReturnValue(new Promise(() => undefined));
  stop = startPublishing({ publish, showsNotes }, pause);
  await vi.waitFor(() => expect(publish).toHaveBeenCalledOnce(), { timeout: 3_000 });
  expect(last()).not.toHaveProperty('notes');
});
