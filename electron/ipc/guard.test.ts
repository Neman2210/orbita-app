// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import { z } from 'zod';

type Handler = (event: unknown, ...args: unknown[]) => Promise<unknown>;
const handlers = vi.hoisted(() => new Map<string, Handler>());
vi.mock('electron', () => ({ ipcMain: { handle: (channel: string, run: Handler) => handlers.set(channel, run) } }));

const { handle, handleHideButton, handleWidget, markHideButton, markWidget } = await import('./guard.ts');

/** Окно и его главный кадр. */
function windowAt(url: string) {
  const mainFrame = { url };
  return { sender: { mainFrame }, senderFrame: mainFrame };
}
const main = windowAt('app://orbita/today');
const widget = windowAt('app://orbita/widget/today-top3');
markWidget(widget.sender as never);
const call = (event: unknown, channel: string, ...args: unknown[]) => handlers.get(channel)?.(event, ...args);
const refused = 'Отправитель не разрешён';

beforeEach(() => handlers.clear());

it('виджету открыты только ярлык, ссылка и раздел', async () => {
  const run = vi.fn();
  handle('launcher:open-item', [z.string()], run);
  handle('launcher:open-url', [z.string()], run);
  handle('app:open-section', [z.string()], run);
  for (const channel of ['launcher:open-item', 'launcher:open-url', 'app:open-section']) await call(widget, channel, 'x');
  expect(run).toHaveBeenCalledTimes(3);

  handle('secrets:get', [z.string()], run);
  handle('campus:get', [z.string()], run);
  handle('campus:open-login', [], run);
  handle('background:get', [], run);
  handle('speech:open-typing', [], run);
  handle('widgets:remove', [z.string()], run);
  handle('launcher:pick-program', [z.string()], run);
  handle('desktop:set-close-to-tray', [z.boolean()], run);
  for (const channel of [...handlers.keys()].slice(3)) {
    await expect(call(widget, channel, 'x'), channel).rejects.toThrow(refused);
  }
  expect(run).toHaveBeenCalledTimes(3);
});

it('виджет остаётся виджетом, даже если страница сменила адрес', async () => {
  handle('secrets:get', [z.string()], vi.fn());
  const moved = { ...widget, senderFrame: widget.sender.mainFrame };
  moved.sender.mainFrame.url = 'app://orbita/today';
  await expect(call(moved, 'secrets:get', 'ключ')).rejects.toThrow(refused);
});

it('каналы окна виджета главному окну закрыты, аргументы проверяются', async () => {
  const run = vi.fn();
  handleWidget('widget:resize', [z.enum(['S', 'M', 'L', 'XL'])], run);
  await expect(call(main, 'widget:resize', 'M')).rejects.toThrow(refused);
  await expect(call(widget, 'widget:resize', 'XXL')).rejects.toThrow('Неверные аргументы');
  await expect(call(widget, 'widget:resize')).rejects.toThrow('Неверные аргументы');
  await expect(call(widget, 'widget:resize', 'M', 'лишнее')).rejects.toThrow('Неверные аргументы');
  await call(widget, 'widget:resize', 'M');
  expect(run).toHaveBeenCalledExactlyOnceWith(widget.sender, 'M');
});

it('скрыть всё может только кнопка, и больше она ничего не может', async () => {
  const button = windowAt('app://orbita/widget/hide');
  markWidget(button.sender as never);
  markHideButton(button.sender as never);
  const run = vi.fn();
  handleHideButton('widget-button:set-hidden', [z.boolean()], run);
  await expect(call(widget, 'widget-button:set-hidden', true)).rejects.toThrow(refused);
  await expect(call(main, 'widget-button:set-hidden', true)).rejects.toThrow(refused);
  await expect(call(button, 'widget-button:set-hidden', 'да')).rejects.toThrow('Неверные аргументы');
  await call(button, 'widget-button:set-hidden', true);
  expect(run).toHaveBeenCalledExactlyOnceWith(true);

  handle('widgets:set-hidden', [z.boolean()], run);
  handle('launcher:open-item', [z.string()], run);
  handle('app:open-section', [z.string()], run);
  handleWidget('widget:finish-editing', [], run);
  for (const [channel, value] of [['widgets:set-hidden', false], ['launcher:open-item', 'x'], ['app:open-section', '/today'], ['widget:finish-editing']] as const) {
    await expect(call(button, channel, value), channel).rejects.toThrow(refused);
  }
  await expect(call(widget, 'widgets:set-hidden', false)).rejects.toThrow(refused);
  expect(run).toHaveBeenCalledOnce();
});

it('чужая страница и вложенный кадр отклоняются', async () => {
  handle('app:version', [], () => '1');
  expect(await call(main, 'app:version')).toBe('1');
  await expect(call(windowAt('https://example.com/'), 'app:version')).rejects.toThrow(refused);
  await expect(call({ ...main, senderFrame: { url: 'app://orbita/today' } }, 'app:version')).rejects.toThrow(refused);
  await expect(call({ ...main, senderFrame: null }, 'app:version')).rejects.toThrow(refused);
});
