import { beforeEach, expect, it, vi } from 'vitest';
import { newId, repos } from '@/data';
import { setPlatformForTests, type Platform } from '@/platform';
import { describeResult, launchSet } from './launch';
import { addItem, itemsOf, linkOf, moveItem, parseSite, removeItem, reorder, restoreItem, safeLink, saveItem, titleOf, withBuiltins } from './model';

const load = async () => withBuiltins(await repos.launcherItems.list({ includeDeleted: true }));
const titles = async () => (await load()).items.map(({ title }) => title);

beforeEach(async () => {
  for (const item of (await load()).items) if (item.kind !== 'builtin') await removeItem(item);
});

it('готовые ярлыки: переименование, удаление и возврат, до правки в базе их нет', async () => {
  expect(await repos.launcherItems.list({ includeDeleted: true })).toEqual([]);
  expect(await titles()).toEqual(['Claude', 'ChatGPT', 'Chrome', 'Telegram']);
  const [claude, chatgpt, browser] = (await load()).items;
  if (!claude || !chatgpt || !browser) throw new Error('Нет ярлыков');
  expect(titleOf(browser, false)).toBe('Safari');
  await saveItem(claude, { title: 'Клод' });
  await removeItem(chatgpt);
  expect(await titles()).toEqual(['Клод', 'Chrome', 'Telegram']);
  expect((await load()).removed.map(({ title }) => title)).toEqual(['ChatGPT']);
  await restoreItem(chatgpt.id);
  expect(await titles()).toEqual(['Клод', 'ChatGPT', 'Chrome', 'Telegram']);
});

it('свой ярлык встаёт в конец и переносится, порядок сохраняется', async () => {
  await addItem(newId(), { title: 'Свой', kind: 'url', url: 'https://site.test/' });
  const { items } = await load();
  expect(items.at(-1)?.title).toBe('Свой');
  await moveItem(items, items.length - 1, 0);
  expect((await titles())[0]).toBe('Свой');
});

it('одинаковый порядок у соседей раздвигается', () => {
  const list = ['а', 'б', 'в'].map((name) => ({ name, order: 0 }));
  expect(reorder(list, 2, 1).map(([{ name }, order]) => [name, order])).toEqual([['а', 0], ['в', 1024], ['б', 2048]]);
  expect(reorder(list, 0, -1)).toEqual([]);
  expect(reorder(list, 2, 3)).toEqual([]);
});

it('ссылки: опасные схемы и чужие сайты под маской отклоняются', () => {
  for (const bad of ['javascript:alert(1)', 'file:///C:/a.exe', 'ms-settings:', 'data:text/html,a', 'https://google.com@evil.test/', 'мусор']) {
    expect(safeLink(bad), bad).toBeNull();
    expect(parseSite(bad), bad).toBeNull();
  }
  expect(safeLink('tg://resolve?domain=a')).toBe('tg://resolve?domain=a');
  expect(parseSite('tg://')).toBeNull();
  expect(parseSite(' youtube.com ')).toBe('https://youtube.com/');
  expect(parseSite('localhost:3000')).toBe('https://localhost:3000/');
});

it('набор: одна неудача не мешает остальным и названа по имени', async () => {
  const openTarget = vi.fn((target: { kind: string; id?: string }) =>
    Promise.resolve(target.id === items[1]?.id ? { ok: false, reason: 'failed', message: 'нет' } : { ok: true }),
  );
  setPlatformForTests({ kind: 'electron', desktop: {}, openTarget } as unknown as Platform);
  const { items } = await load();
  const inside = itemsOf({ itemIds: [...items.slice(0, 3).map(({ id }) => id), newId()] }, items);
  const result = await launchSet(inside);
  expect(openTarget).toHaveBeenCalledTimes(3);
  // На ПК уходит только id: ссылка и программа main неизвестны от страницы.
  expect(openTarget.mock.calls[0]?.[0]).toEqual({ kind: 'launcherItem', id: items[0]?.id });
  expect(describeResult(result)).toBe('Открыто: 2 из 3. Не открылось: ChatGPT.');
  setPlatformForTests(undefined);
});

it('ссылки готовых ярлыков для iPhone', () => {
  expect(withBuiltins([]).items.map(linkOf)).toEqual([
    'https://claude.ai/new', 'https://chatgpt.com/', 'https://www.google.com/', 'tg://',
  ]);
});
