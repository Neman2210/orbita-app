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

it('спрятанное помнится, в прежних файлах всё показано', () => {
  const file = { version: 2, items: [row(randomUUID())] };
  expect(storeSchema.parse(file).hidden).toBe(false);
  expect(storeSchema.parse({ ...file, hidden: true }).hidden).toBe(true);
  expect(storeSchema.parse({ ...file, hidden: 'мусор' })).toMatchObject({ hidden: false, items: [{ widget: 'today-top3' }] });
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

it('файл до появления сетки: места и своя плотность остаются, обычная плотность становится общей', () => {
  const [a, b] = [randomUUID(), randomUUID()];
  const place = { x: 40, y: 30, width: 400, height: 300, label: 'Ноутбук' };
  const old = storeSchema.parse({ items: [{ ...row(a), opacity: 82, places: { 1: place } }, { ...row(b), opacity: 95 }] });
  expect(old).toMatchObject({ version: 1, look: { background: 'app', opacity: 82 }, before: null });
  expect(old.items).toMatchObject([
    { opacity: null, background: null, places: { 1: place } },
    { opacity: 95, background: null },
  ]);
  // В новом файле своя плотность 82 это уже выбор владельца.
  // Плотности «Прозрачного» в прежних файлах нет: подбирается сама.
  expect(old).toMatchObject({ look: { clear: null }, items: [{ clear: null }, { clear: null }] });
  const saved = storeSchema.parse({ ...old, version: 2, items: [{ ...old.items[0], opacity: 82 }] });
  expect(saved).toMatchObject({ version: 2, items: [{ opacity: 82 }] });
  expect(storeSchema.parse({ ...saved, look: { background: 'чужой' }, before: 'мусор' })).toMatchObject({ look: { background: 'app' }, before: null });
});

it('выбранный размер и место при другом разрешении переживают перезапуск', () => {
  const grid = { cols: 8, rows: 5 };
  const place = { col: 0, row: 0, cols: 2, rows: 2, grid, label: 'Ноутбук', want: { cols: 4, rows: 4 }, was: { col: 9, row: 0, cols: 4, rows: 4, grid: { cols: 15, rows: 9 } } };
  const { items } = storeSchema.parse({ version: 2, items: [{ ...row(randomUUID()), places: { 1: place } }] });
  expect(items[0]?.places['1']).toEqual(place);
  // Негодная память о размере не уносит сам виджет.
  const spoiled = { ...place, want: { cols: -1 }, was: 'мусор' };
  const kept = storeSchema.parse({ version: 2, items: [{ ...row(randomUUID()), places: { 1: spoiled } }] });
  expect(kept.items[0]?.places['1']).toEqual({ ...place, want: undefined, was: undefined });
});
