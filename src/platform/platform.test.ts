import { afterEach, expect, it, vi } from 'vitest';
import type { OrbitaBridge } from '../../electron/shared/bridge.ts';
import { detectPlatform, getPlatform, initPlatform, setPlatformForTests } from '.';

afterEach(() => {
  delete window.orbita;
  delete window.Capacitor;
  setPlatformForTests(undefined);
});

it('до инициализации сообщает понятную ошибку', () => {
  expect(() => getPlatform()).toThrow('initPlatform');
});

it('выбирает платформу по окружению', () => {
  expect(detectPlatform()).toBe('web');
  window.Capacitor = { isNativePlatform: () => true };
  expect(detectPlatform()).toBe('ios');
  window.orbita = {} as OrbitaBridge;
  expect(detectPlatform()).toBe('electron');
});

it('веб: секреты живут в памяти, программы ПК недоступны', async () => {
  const platform = await initPlatform();
  await platform.secrets.set('k', 'v');
  expect(await platform.secrets.get('k')).toBe('v');
  await platform.secrets.delete('k');
  expect(await platform.secrets.get('k')).toBeNull();
  expect(await platform.openTarget({ kind: 'launcherItem', id: '1' })).toMatchObject({ reason: 'unsupported' });
});

it('electron: ярлык уходит в main только по id', async () => {
  const openItem = vi.fn().mockResolvedValue({ ok: true });
  window.orbita = { launcher: { openItem, openUrl: vi.fn() }, campus: {} } as unknown as OrbitaBridge;
  const platform = await initPlatform();
  await platform.openTarget({ kind: 'launcherItem', id: 'abc', url: 'tg://' });
  expect(openItem).toHaveBeenCalledExactlyOnceWith('abc');
});
