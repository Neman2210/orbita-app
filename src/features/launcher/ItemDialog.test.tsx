import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, expect, it, vi } from 'vitest';
import { repos } from '@/data';
import { setPlatformForTests, type Platform } from '@/platform';
import { ItemDialog } from './ItemDialog';
import { withBuiltins } from './model';

beforeAll(() => {
  // В jsdom нет модальных окон.
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.open = false;
  };
});

it('«Найти снова» и сразу «Отмена»: выбранная вручную программа остаётся', async () => {
  const [item] = withBuiltins(await repos.launcherItems.list({ includeDeleted: true })).items;
  if (!item) throw new Error('Нет ярлыка');
  /** Программы main: ярлык → имя. Поиск меню «Пуск» идёт, пока его не отпустят. */
  const programs = new Map([[item.id, 'Своя.exe']]);
  let finishSearch: () => void = () => undefined;
  const searching = new Promise<void>((resolve) => (finishSearch = resolve));
  const forgetProgram = vi.fn(async (id: string) => {
    programs.delete(id);
    if (id !== item.id) return;
    await searching;
    programs.set(id, 'Найденная.exe');
  });
  const desktop = {
    listPrograms: () => Promise.resolve([...programs].map(([itemId, name]) => ({ itemId, name }))),
    bindInstalled: (id: string, from: string) => {
      const name = programs.get(from);
      if (!name) return Promise.reject(new Error('Такой программы в списке нет'));
      programs.set(id, name);
      return Promise.resolve({ itemId: id, name });
    },
    forgetProgram,
  };
  setPlatformForTests({ kind: 'electron', desktop } as unknown as Platform);
  const props = { item, removed: [], program: 'Своя.exe', onClose: () => undefined, onProgramsChanged: () => Promise.resolve() };
  const view = render(<ItemDialog {...props} />);

  await userEvent.click(screen.getByRole('button', { name: 'Найти снова' }));
  await waitFor(() => expect(forgetProgram).toHaveBeenCalledWith(item.id));
  view.unmount();
  finishSearch();
  await waitFor(() => expect([...programs]).toEqual([[item.id, 'Своя.exe']]));
  setPlatformForTests(undefined);
});
