import { readFileSync } from 'node:fs';
import { beforeEach, expect, it, vi } from 'vitest';
import { linkOf, titleOf, withBuiltins } from '@/features/launcher/model';

type Listener = (event: { url: string }) => void;
const opened = vi.hoisted((): { deliver: Listener } => ({ deliver: () => undefined }));
const addListener = vi.hoisted(() =>
  vi.fn((_name: string, listener: Listener) => {
    opened.deliver = listener;
    return Promise.resolve({ remove: () => Promise.resolve() });
  }),
);
vi.mock('@capacitor/app', () => ({ App: { addListener } }));

beforeEach(() => {
  vi.resetModules();
  addListener.mockClear();
});

it('ссылка виджета открывает раздел, чужая ничего не делает', async () => {
  const { onWidgetLink } = await import('./links');
  const listener = vi.fn();
  const stop = onWidgetLink(listener);
  expect(addListener).toHaveBeenCalledExactlyOnceWith('appUrlOpen', expect.any(Function));
  for (const url of ['orbita://open/settings', 'orbita://open/today?x=1', 'https://evil.test/today', 'orbita://launch/claude', 'orbita://open/notes/1', '']) {
    opened.deliver({ url });
  }
  expect(listener).not.toHaveBeenCalled();
  opened.deliver({ url: 'orbita://open/campus/assignments' });
  expect(listener).toHaveBeenCalledExactlyOnceWith('/campus/assignments');
  opened.deliver({ url: 'orbita://open/notes/00000000-0000-4000-8000-00000000000a' });
  expect(listener).toHaveBeenLastCalledWith('/notes/00000000-0000-4000-8000-00000000000a');
  stop();
});

it('переподписка не теряет ссылку: она ждёт следующего слушателя', async () => {
  const { onWidgetLink } = await import('./links');
  onWidgetLink(vi.fn())();
  opened.deliver({ url: 'orbita://open/contests' });
  const listener = vi.fn();
  onWidgetLink(listener);
  expect(listener).toHaveBeenCalledExactlyOnceWith('/contests');
  onWidgetLink(vi.fn());
  expect(addListener).toHaveBeenCalledOnce();
});

it('«Запуск» в виджете открывает то же, что готовые ярлыки приложения', () => {
  const swift = readFileSync('ios/App/Rules/Sources/Rules/Widgets/WidgetLink.swift', 'utf8');
  const links = Object.fromEntries([...swift.matchAll(/case \.(\w+): URL\(string: "([^"]+)"\)/g)].map(([, name = '', url]) => [name, url] as const));
  const titles = Object.fromEntries([...swift.matchAll(/case \.(\w+): "([^"]+)"/g)].map(([, name = '', title]) => [name, title] as const));
  const { items } = withBuiltins([]);
  expect(links).toEqual(Object.fromEntries(items.map((item) => [item.builtinId, linkOf(item)])));
  expect(titles).toEqual(Object.fromEntries(items.map((item) => [item.builtinId, titleOf(item, false)])));
});
