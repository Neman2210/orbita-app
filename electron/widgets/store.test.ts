// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '' } }));
const { maxWidgets, storeSchema } = await import('./store.ts');

const row = (id: string, widget = 'today-top3') => ({ id, widget, size: 'M', opacity: 85, home: '1', places: {} });

it('два виджета с одним id: остаётся первый, испорченная строка пропадает одна', () => {
  const [a, b] = [randomUUID(), randomUUID()];
  const { items } = storeSchema.parse({ items: [row(a, 'today-plan'), { id: 'мусор' }, row(a), row(b)] });
  expect(items.map(({ id, widget }) => [id, widget])).toEqual([
    [a, 'today-plan'],
    [b, 'today-top3'],
  ]);
});

it('страница «Сегодня» только одна', () => {
  const [a, b, c] = [randomUUID(), randomUUID(), randomUUID()];
  const { items } = storeSchema.parse({ items: [row(a, 'today'), row(b, 'today-plan'), row(c, 'today')] });
  expect(items.map(({ id }) => id)).toEqual([a, b]);
});

it('копии не занимают место среди разрешённых', () => {
  const copy = randomUUID();
  const items = [...Array<string>(maxWidgets).fill(copy), randomUUID()].map((id) => row(id));
  expect(storeSchema.parse({ items }).items).toHaveLength(2);
});
