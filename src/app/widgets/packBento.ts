export interface BentoItem {
  id: string;
  cols: number;
  rows: number;
}

export interface BentoCell extends BentoItem {
  col: number;
  row: number;
}

/**
 * Раскладывает карточки по сетке по порядку и растягивает соседей на пустые места,
 * чтобы после скрытия любого виджета не оставалось дыр. Координаты начинаются с нуля.
 */
export function packBento(items: readonly BentoItem[], columns: number): BentoCell[] {
  return packDense(items, columns) ?? packShelves(items, columns);
}

/** Каждая карточка встаёт на первое свободное место. `null`, если дыру не закрыть растягиванием. */
function packDense(items: readonly BentoItem[], columns: number): BentoCell[] | null {
  type Area = Omit<BentoCell, 'id'>;
  const taken = new Set<number>();
  const keysOf = ({ col, row, cols, rows }: Area) =>
    Array.from({ length: cols * rows }, (_, index) => (row + Math.floor(index / cols)) * columns + col + (index % cols));
  const isFree = (area: Area) =>
    area.col >= 0 && area.col + area.cols <= columns && keysOf(area).every((key) => !taken.has(key));
  const take = (area: Area) => keysOf(area).forEach((key) => taken.add(key));

  const cells = items.map((item): BentoCell => {
    const cols = Math.min(item.cols, columns);
    for (let row = 0; ; row++) {
      for (let col = 0; col + cols <= columns; col++) {
        const cell = { ...item, cols, col, row };
        if (!isFree(cell)) continue;
        take(cell);
        return cell;
      }
    }
  });

  const height = Math.max(0, ...cells.map((cell) => cell.row + cell.rows));
  const grow = (cell: BentoCell): boolean => {
    const { col, row, cols, rows } = cell;
    const right = { col: col + cols, row, cols: 1, rows };
    const left = { col: col - 1, row, cols: 1, rows };
    const down = { col, row: row + rows, cols, rows: 1 };
    const strip = [right, left, down].find((area) => area.row < height && isFree(area));
    if (!strip) return false;
    take(strip);
    if (strip === down) cell.rows += 1;
    else cell.cols += 1;
    if (strip === left) cell.col -= 1;
    return true;
  };
  while (cells.some(grow));

  return taken.size === height * columns ? cells : null;
}

/** Запасной вариант: простые ряды одинаковой высоты, лишняя ширина делится между карточками ряда. */
function packShelves(items: readonly BentoItem[], columns: number): BentoCell[] {
  const shelves: BentoItem[][] = [];
  let free = 0;
  for (const item of items) {
    const cols = Math.min(item.cols, columns);
    if (cols > free) {
      shelves.push([]);
      free = columns;
    }
    shelves.at(-1)?.push({ ...item, cols });
    free -= cols;
  }

  let row = 0;
  return shelves.flatMap((shelf) => {
    const rows = Math.max(...shelf.map((item) => item.rows));
    const extra = columns - shelf.reduce((sum, item) => sum + item.cols, 0);
    let col = 0;
    const cells = shelf.map((item, index) => {
      const cols = item.cols + Math.floor(extra / shelf.length) + (index < extra % shelf.length ? 1 : 0);
      const cell = { ...item, cols, rows, col, row };
      col += cols;
      return cell;
    });
    row += rows;
    return cells;
  });
}
