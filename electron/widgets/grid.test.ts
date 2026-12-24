// @vitest-environment node
import { expect, it } from 'vitest';
import {
  arrange,
  boundsOf,
  drop,
  firstFree,
  gap,
  gridOf,
  hasOverlaps,
  isInside,
  isTidy,
  settle,
  spans,
  step,
  stretch,
  type Cell,
  type Entry,
  type Grid,
  type Wish,
} from './grid.ts';

const sizes = ['S', 'M', 'L', 'XL'] as const;
/** Рабочая область без панели задач (48 точек) при масштабах Windows. */
const screens = [
  [1366, 768],
  [1920, 1080],
  [2560, 1440],
  [3840, 2160],
].flatMap(([width = 0, height = 0]) =>
  [1, 1.25, 1.5, 1.75].map((scale) => ({
    name: `${width}×${height}, ${scale * 100}%`,
    area: { x: 100, y: -50, width: Math.floor(width / scale), height: Math.floor(height / scale) - 48 },
  })),
);
/** Повторяемая случайность: упавший набор можно прогнать снова. */
function random(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return Math.floor((state / 2_147_483_648) * below);
  };
}
const fullHd = gridOf({ x: 0, y: 0, width: 1920, height: 1032 });
const entry = (id: string, size: Entry['size'], col: number, row: number, span: Partial<Cell> = {}): Entry => ({
  id,
  size,
  cell: { col, row, ...spans[size], ...span },
});
const cellsOf = (placed: ReadonlyMap<string, Cell | null> | null) => [...(placed?.values() ?? [])].flatMap((cell) => cell ?? []);

/** Нет наложений, всё на мониторе, до ближайшего соседа по стороне ровно один промежуток, если они рядом. */
function expectSound(cells: Cell[], grid: Grid, area: { x: number; y: number; width: number; height: number }) {
  expect(hasOverlaps(cells)).toBe(false);
  expect(cells.every((cell) => isInside(cell, grid))).toBe(true);
  const boxes = cells.map((cell) => boundsOf(grid, cell));
  for (const box of boxes) {
    expect(box.x).toBeGreaterThanOrEqual(area.x);
    expect(box.y).toBeGreaterThanOrEqual(area.y);
    expect(box.x + box.width).toBeLessThanOrEqual(area.x + area.width);
    expect(box.y + box.height).toBeLessThanOrEqual(area.y + area.height);
  }
  cells.forEach((a, index) =>
    cells.forEach((b, other) => {
      const [one, two] = [boxes[index], boxes[other]];
      if (one && two && a.col + a.cols === b.col) expect(two.x - one.x - one.width).toBe(gap);
      if (one && two && a.row + a.rows === b.row) expect(two.y - one.y - one.height).toBe(gap);
    }),
  );
}

it.each(screens)('$name: размеры складываются без щелей и не меньше нужного содержимому', ({ area }) => {
  const grid = gridOf(area);
  const all = boundsOf(grid, { col: 0, row: 0, cols: grid.cols, rows: grid.rows });
  // Поля у краёв почти равны промежутку: разница меньше одной клетки на всю сетку.
  const margins = [all.x - area.x, area.x + area.width - all.x - all.width, all.y - area.y, area.y + area.height - all.y - all.height];
  for (const margin of margins) expect(Math.abs(margin - gap)).toBeLessThanOrEqual(grid.cols / 2 + 1);
  const at = (size: Entry['size']) => boundsOf(grid, { col: 0, row: 0, ...spans[size] });
  const sum = (...list: number[]) => list.reduce((total, one) => total + one + gap, -gap);
  const [s, m, l, xl] = sizes.map(at) as [ReturnType<typeof at>, ReturnType<typeof at>, ReturnType<typeof at>, ReturnType<typeof at>];
  expect([sum(s.width, s.width, s.width), sum(m.width, m.width), sum(s.width, l.width)]).toEqual([xl.width, xl.width, xl.width]);
  expect([sum(s.height, s.height), l.height]).toEqual([xl.height, xl.height]);
  expect(sum(s.height, s.height, s.height)).toBe(sum(m.height, m.height));
  // 1366×768 при 175% это 780×391 точек: ниже 4 рядов сетка не бывает, и там карточки чуть ниже.
  expect(s.width).toBeGreaterThanOrEqual(238);
  expect(s.height).toBeGreaterThanOrEqual(area.height < 400 ? 170 : 194);
});

it('набор владельца на 1920×1080 раскладывается без дыр, повторно ничего не двигается', () => {
  // Место из снимка: дата налезает на «Запуск», отступы разные.
  const wishes: Wish[] = [
    { id: 'запуск', size: 'S', cell: { col: 10.4, row: 0.3, cols: 2.2, rows: 2 }, from: fullHd },
    { id: 'дата', size: 'M', cell: { col: 11.2, row: 1.1, cols: 3, rows: 3 }, from: fullHd },
    { id: 'расписание', size: 'L', cell: { col: 5.1, row: 0.2, cols: 4, rows: 4.4 }, from: fullHd },
    { id: 'кампус', size: 'L', cell: { col: 0.7, row: 0.4, cols: 4, rows: 4.4 }, from: fullHd },
    { id: 'проекты', size: 'L', cell: { col: 0.8, row: 4.9, cols: 4, rows: 4.4 }, from: fullHd },
    { id: 'заметки', size: 'M', cell: { col: 5.3, row: 5.2, cols: 3, rows: 3 }, from: fullHd },
    { id: 'топ-3', size: 'M', cell: { col: 9.1, row: 5.4, cols: 3, rows: 3 }, from: fullHd },
  ];
  const area = { x: 0, y: 0, width: 1920, height: 1032 };
  const settled = settle(wishes, fullHd);
  expect(cellsOf(settled)).toHaveLength(7);
  expectSound(cellsOf(settled), fullHd, area);

  const entries = wishes.map(({ id, size }) => ({ id, size, cell: settled.get(id) ?? { col: 0, row: 0, cols: 0, rows: 0 } }));
  const tidy = arrange(entries, fullHd);
  expectSound(cellsOf(tidy), fullHd, area);
  const after = entries.map((one) => ({ ...one, cell: tidy?.get(one.id) ?? one.cell }));
  expect(isTidy(after, fullHd)).toBe(true);
  expect(arrange(after, fullHd)).toEqual(tidy);
});

it('случайные наборы: нет наложений, равные промежутки, всё на мониторе, повторный прогон ничего не двигает', () => {
  let failed = 0;
  for (let seed = 1; seed <= 400; seed++) {
    const next = random(seed);
    const screen = screens[next(screens.length)];
    if (!screen) throw new Error('Нет монитора');
    const grid = gridOf(screen.area);
    const wishes = Array.from({ length: 1 + next(12) }, (_, index): Wish => {
      const size = sizes[next(4)] ?? 'S';
      // Поровну: место из этой сетки, из чужой, из пикселей и вовсе без места.
      const from = next(2) ? grid : { cols: 6 + next(24), rows: 4 + next(16) };
      const kind = next(4);
      const cell = { col: next(from.cols), row: next(from.rows), ...spans[size] };
      return { id: `${index}`, size, from, cell: kind === 0 ? null : kind === 1 ? { ...cell, col: cell.col + 0.37, row: cell.row - 0.4 } : cell };
    });
    const settled = settle(wishes, grid);
    expect(settled.size).toBe(wishes.length);
    expectSound(cellsOf(settled), grid, screen.area);
    const entries = wishes.flatMap(({ id, size }) => {
      const cell = settled.get(id);
      return cell ? [{ id, size, cell }] : [];
    });
    // Записали и открыли снова: никто не сдвинулся.
    expect(settle(entries.map((one) => ({ ...one, from: grid })), grid)).toEqual(new Map(entries.map(({ id, cell }) => [id, cell])));
    // Лишним сказано «нет места», только когда разложить все и правда нельзя.
    if (entries.length < wishes.length) continue;

    const tidy = arrange(entries, grid);
    if (!tidy) {
      failed++;
      continue;
    }
    expectSound(cellsOf(tidy), grid, screen.area);
    const after = entries.map((one) => ({ ...one, cell: tidy.get(one.id) ?? one.cell }));
    expect(isTidy(after, grid), `набор ${seed}`).toBe(true);
    expect(arrange(after, grid)).toEqual(tidy);
  }
  // Стоят, но ровно не складываются: только очень тесные наборы.
  expect(failed).toBeLessThan(12);
});

it('другое разрешение: группа переезжает целиком и держится своего края, тесно: тот же порядок заново', () => {
  const entries = [entry('a', 'L', fullHd.cols - 8, 0), entry('b', 'L', fullHd.cols - 4, 0), entry('c', 'M', fullHd.cols - 3, 4)];
  const wishes = entries.map((one) => ({ ...one, from: { cols: fullHd.cols, rows: fullHd.rows } }));
  const wide = gridOf({ x: 0, y: 0, width: 2560, height: 1392 });
  const moved = settle(wishes, wide);
  expect(entries.map(({ id }) => moved.get(id)?.col)).toEqual([wide.cols - 8, wide.cols - 4, wide.cols - 3]);
  const small = gridOf({ x: 0, y: 0, width: 1097, height: 569 });
  const squeezed = settle(wishes, small);
  expect(hasOverlaps(cellsOf(squeezed))).toBe(false);
  // Большие экраны ничего не забыли.
  expect(settle(wishes, fullHd)).toEqual(new Map(entries.map(({ id, cell }) => [id, cell])));
});

it('отпустили на занятом: ближайшее свободное, на соседе такого же размера: обмен', () => {
  const from: Cell = { col: 0, row: 0, ...spans.S };
  const others = [entry('m', 'M', 4, 0), entry('s', 'S', 8, 0)];
  expect(drop(from, { ...from, col: 5.1, row: 1.2 }, others, fullHd)).toEqual({ cell: { ...from, col: 5, row: 3 }, swapped: null });
  expect(drop(from, { ...from, col: 8.4, row: -0.3 }, others, fullHd)).toEqual({ cell: { ...from, col: 8 }, swapped: 's' });
  expect(drop(from, { ...from, col: 0.4, row: 0.4 }, others, fullHd).cell).toEqual(from);
  expect(drop(from, { ...from, col: 900, row: 900 }, others, fullHd).cell).toEqual({ ...from, col: fullHd.cols - 2, row: fullHd.rows - 2 });
  // Свободного места нет: остаётся на своём.
  const full = [entry('всё', 'XL', 2, 0, { cols: fullHd.cols - 2, rows: fullHd.rows }), entry('низ', 'S', 0, 2, { rows: fullHd.rows - 2 })];
  expect(drop(from, { ...from, col: 7 }, full, fullHd)).toEqual({ cell: from, swapped: null });
});

it('стрелка: одна клетка, через соседа, на край не выходит', () => {
  const from: Cell = { col: 1, row: 0, ...spans.S };
  const others = [entry('m', 'M', 4, 0)];
  expect(step(from, { cols: 1, rows: 0 }, others, fullHd).cell.col).toBe(2);
  expect(step({ ...from, col: 2 }, { cols: 1, rows: 0 }, others, fullHd).cell.col).toBe(7);
  expect(step({ ...from, col: 2 }, { cols: 1, rows: 0 }, [entry('s', 'S', 4, 0)], fullHd)).toMatchObject({ cell: { col: 4 }, swapped: 's' });
  expect(step(from, { cols: 0, rows: -1 }, others, fullHd).cell).toEqual(from);
  expect(step(from, { cols: 0, rows: 0 }, others, fullHd).cell).toEqual(from);
});

it('размер растёт до соседа и до предела, меньше своего не бывает', () => {
  const from: Cell = { col: 0, row: 0, ...spans.M };
  const others = [entry('s', 'S', 4, 0)];
  expect(stretch('M', from, { cols: 9, rows: 3 }, others, fullHd)).toMatchObject({ cols: 4, rows: 3 });
  expect(stretch('M', from, { cols: 9, rows: 9 }, [], fullHd)).toMatchObject({ cols: 5, rows: 5 });
  expect(stretch('M', from, { cols: 1, rows: 1 }, others, fullHd)).toEqual(from);
});

it('новый виджет: справа сверху, потом ниже; полный монитор: места нет', () => {
  const taken: Cell[] = [];
  for (let cell = firstFree('S', taken, fullHd); cell; cell = firstFree('S', taken, fullHd)) taken.push(cell);
  expect(taken.slice(0, 2)).toEqual([
    { col: fullHd.cols - 2, row: 0, cols: 2, rows: 2 },
    { col: fullHd.cols - 2, row: 2, cols: 2, rows: 2 },
  ]);
  expect(taken).toHaveLength(Math.floor(fullHd.cols / 2) * Math.floor(fullHd.rows / 2));
  expect(hasOverlaps(taken)).toBe(false);
});
