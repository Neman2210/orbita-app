import { expect, it } from 'vitest';
import { packBento, type BentoCell } from './packBento';

const items = [
  { id: 'date', cols: 5, rows: 3 },
  { id: 'top3', cols: 4, rows: 3 },
  { id: 'launcher', cols: 3, rows: 3 },
  { id: 'plan', cols: 4, rows: 4 },
  { id: 'campus', cols: 4, rows: 2 },
  { id: 'habits', cols: 4, rows: 2 },
  { id: 'inbox', cols: 4, rows: 2 },
  { id: 'goals', cols: 4, rows: 2 },
  { id: 'notes', cols: 5, rows: 2 },
  { id: 'projects', cols: 7, rows: 2 },
];

function coverage(cells: BentoCell[], columns: number) {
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

it('полный набор занимает сетку без изменений размеров', () => {
  const cells = packBento(items, 12);
  expect(cells.map(({ cols, rows }) => ({ cols, rows }))).toEqual(items.map(({ cols, rows }) => ({ cols, rows })));
  expect(coverage(cells, 12)).toEqual({ overlaps: 0, holes: 0 });
});

it.each([12, 6])('при любом наборе скрытых виджетов нет наложений и дыр, колонок %i', (columns) => {
  for (let mask = 1; mask < 2 ** items.length; mask++) {
    const visible = items.filter((_, index) => mask & (1 << index));
    const result = coverage(packBento(visible, columns), columns);
    expect({ mask, ...result }).toEqual({ mask, overlaps: 0, holes: 0 });
  }
});

it('пустой набор', () => {
  expect(packBento([], 12)).toEqual([]);
});
