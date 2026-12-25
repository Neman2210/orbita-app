// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';

const keyboard = vi.hoisted(() => ({ register: vi.fn(), unregister: vi.fn() }));
const env = vi.hoisted(() => ({ hidden: false }));
vi.mock('electron', () => ({ app: { isPackaged: true }, globalShortcut: keyboard }));
vi.mock('../desktop/env.ts', () => env);
const { createShortcut } = await import('./shortcut.ts');

beforeEach(() => {
  vi.resetAllMocks();
  env.hidden = false;
});

it('сочетание занято, только пока есть виджеты', () => {
  keyboard.register.mockReturnValue(true);
  const onPress = vi.fn();
  const shortcut = createShortcut(onPress);
  shortcut.use(false);
  expect(keyboard.register).not.toHaveBeenCalled();
  shortcut.use(true);
  shortcut.use(true);
  expect(keyboard.register).toHaveBeenCalledExactlyOnceWith('Ctrl+Alt+`', onPress);
  expect(shortcut.state()).toEqual({ keys: 'Ctrl + Alt + Ё', works: true });
  shortcut.use(false);
  expect(keyboard.unregister).toHaveBeenCalledOnce();
  expect(shortcut.state().works).toBe(false);
});

it('занято другой программой: не падает, честно говорит и пробует снова', () => {
  keyboard.register.mockReturnValueOnce(false).mockImplementationOnce(() => {
    throw new Error('нельзя');
  });
  const shortcut = createShortcut(vi.fn());
  shortcut.use(true);
  expect(shortcut.state().works).toBe(false);
  shortcut.use(true);
  expect(shortcut.state().works).toBe(false);
  keyboard.register.mockReturnValue(true);
  shortcut.use(true);
  expect(shortcut.state().works).toBe(true);
});

it('автотест настоящее сочетание не занимает', () => {
  env.hidden = true;
  const shortcut = createShortcut(vi.fn());
  shortcut.use(true);
  shortcut.use(false);
  expect(keyboard.register).not.toHaveBeenCalled();
  expect(keyboard.unregister).not.toHaveBeenCalled();
});
