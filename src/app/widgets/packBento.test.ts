import { expect, it } from 'vitest';
import { widgetSizes, type WidgetSize } from '../feature';
import { packBento, type BentoCell } from './packBento';
import { grids, type Grid } from './sizes';

function problems(cells: BentoCell[], columns: number) {
  const seen = new Set<string>();
  let overlaps = 0;
  for (const { col, row, cols, rows } of cells) {
    for (let y = row; y < row + rows; y++) {
      for (let x = col; x < col + cols; x++) {
        if (x < 0 || x >= columns || seen.has(`${x}:${y}`)) overlaps += 1;
        seen.add(`${x}:${y}`);
      }
    }
  }
  const height = Math.max(0, ...cells.map((cell) => cell.row + cell.rows));
  return { overlaps, holes: height * columns - seen.size };
}

const pack = (sizes: readonly WidgetSize[], { columns, cells }: Grid) =>
  packBento(
    sizes.map((size, index) => ({ id: String(index), ...cells[size] })),
    columns,
  );

/** Повторяемые «случайные» числа: упавший набор можно воспроизвести. */
function* sequence(seed: number) {
  let state = seed;
  for (;;) {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
    yield state / 0x7fffffff;
  }
}

it.each(Object.entries(grids))('сетка %s: любой порядок и размеры без наложений и дыр', (_name, grid) => {
  const random = sequence(7);
  const next = () => random.next().value ?? 0;
  for (let round = 0; round < 600; round++) {
    const sizes = Array.from({ length: 1 + Math.floor(next() * 12) }, () => widgetSizes[Math.floor(next() * 4)] ?? 'S');
    expect({ sizes, ...problems(pack(sizes, grid), grid.columns) }).toEqual({ sizes, overlaps: 0, holes: 0 });
  }
});

it.each(Object.entries(grids))('сетка %s: виджет не становится меньше своего размера', (_name, grid) => {
  const cells = pack(['M', 'S', 'XL', 'L', 'S'], grid);
  (['M', 'S', 'XL', 'L', 'S'] as const).forEach((size, index) => {
    expect(cells[index]?.cols).toBeGreaterThanOrEqual(grid.cells[size].cols);
    expect(cells[index]?.rows).toBeGreaterThanOrEqual(grid.cells[size].rows);
  });
});

it('пустой набор', () => {
  expect(packBento([], 12)).toEqual([]);
});
