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

it('electron: голосовой ввод открывает система, отказ приходит значением', async () => {
  const refusal = { ok: false, reason: 'denied', message: 'Окно не впереди.' };
  const openTyping = vi.fn().mockResolvedValue(refusal);
  window.orbita = { launcher: {}, campus: {}, speech: { openTyping } } as unknown as OrbitaBridge;
  const { speech } = await initPlatform();
  if (speech?.kind !== 'system') throw new Error('Нет голосового ввода');
  expect(await speech.openTyping()).toEqual(refusal);
  expect(openTyping).toHaveBeenCalledExactlyOnceWith();
});

it('electron: сигнал отмены превращается в вызов cancel с id запроса', async () => {
  let finish: (value: unknown) => void = () => undefined;
  const request = vi.fn(() => new Promise((resolve) => (finish = resolve)));
  const cancel = vi.fn().mockResolvedValue(undefined);
  window.orbita = { launcher: {}, campus: {}, http: { request, cancel } } as unknown as OrbitaBridge;
  const { http } = await initPlatform();
  const controller = new AbortController();
  const input = { url: 'https://site.test/', method: 'GET', timeoutMs: 1_000 } as const;
  const pending = http.request({ ...input, signal: controller.signal });
  // Сигнал через мост не передать, туда уходят только простые данные.
  expect(request).toHaveBeenCalledExactlyOnceWith(expect.any(String), input);
  controller.abort();
  expect(cancel).toHaveBeenCalledExactlyOnceWith(...((request.mock.calls[0] as unknown[]) ?? []).slice(0, 1));
  finish({ ok: false, reason: 'cancelled', message: '' });
  expect(await pending).toMatchObject({ reason: 'cancelled' });

  expect(await http.request({ ...input, signal: controller.signal })).toMatchObject({ reason: 'cancelled' });
  expect(request).toHaveBeenCalledOnce();
});

it('веб: поиск по сайтам честно недоступен', async () => {
  const { http } = await initPlatform();
  expect(http.available).toBe(false);
  expect(await http.request({ url: 'https://site.test/', method: 'GET', timeoutMs: 1_000 })).toMatchObject({
    ok: false,
    reason: 'unsupported',
  });
});
