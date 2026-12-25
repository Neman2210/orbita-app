import { fireEvent, render, screen } from '@testing-library/react';
import { beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { Toaster } from '@/design';
import type { WidgetWindowApi, WidgetWindowState } from '@/platform';
import { WidgetEditor } from './WidgetEditor';

const failed = 'Не получилось сохранить. Попробуй ещё раз.';
const state: WidgetWindowState = { placed: true, typing: false, size: 'M', look: { background: 'app', opacity: 85, clear: null }, editing: true, hidden: false, canRestore: false, background: null, wallpaper: 'still', covered: [] };
const api = {
  get: vi.fn<WidgetWindowApi['get']>(),
  drag: vi.fn<WidgetWindowApi['drag']>(),
  resize: vi.fn<WidgetWindowApi['resize']>(),
  remove: vi.fn<WidgetWindowApi['remove']>(),
  finishEditing: vi.fn<WidgetWindowApi['finishEditing']>(),
  arrange: vi.fn<WidgetWindowApi['arrange']>(),
  restore: vi.fn<WidgetWindowApi['restore']>(),
  focus: vi.fn<WidgetWindowApi['focus']>(),
  type: vi.fn<WidgetWindowApi['type']>(),
  setHidden: vi.fn<WidgetWindowApi['setHidden']>(),
  onState: () => () => undefined,
};

beforeAll(() => {
  // В jsdom нет захвата указателя и popover.
  Object.assign(HTMLElement.prototype, {
    setPointerCapture: () => undefined,
    releasePointerCapture: () => undefined,
    hasPointerCapture: () => false,
    showPopover(this: HTMLElement) {
      this.removeAttribute('popover');
    },
    hidePopover: () => undefined,
  });
});
beforeEach(() => {
  api.drag.mockReset().mockRejectedValue(new Error('Правка выключена'));
  api.get.mockReset();
});

const page = (editing: boolean) => (
  <>
    {editing && <WidgetEditor api={api} size="M" />}
    <Toaster />
  </>
);
const settle = () => new Promise((done) => setTimeout(done, 50));

it('правку закончили из настроек посреди переноса: ложной ошибки нет', async () => {
  api.get.mockResolvedValue({ ...state, editing: false });
  const { rerender } = render(page(true));
  fireEvent.pointerDown(screen.getByRole('group'), { button: 0, pointerId: 1 });
  rerender(page(false));
  await settle();
  expect(api.drag).toHaveBeenCalledWith({ mode: 'move', dx: 0, dy: 0 }, true);
  expect(screen.queryByText(failed)).not.toBeInTheDocument();
});

it('место и правда не сохранилось: ошибка видна', async () => {
  api.get.mockResolvedValue(state);
  render(page(true));
  fireEvent.keyDown(screen.getByRole('button', { name: /^Переместить/ }), { key: 'ArrowDown' });
  expect(await screen.findByText(failed)).toBeInTheDocument();
});
