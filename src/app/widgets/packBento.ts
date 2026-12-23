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
 * Раскладывает карточки по сетке по порядку и растягивает их на пустые места, чтобы дыр не было
 * при любом наборе и размерах. Координаты начинаются с нуля.
 * Из двух раскладок берёт более низкую: в ней карточки меньше растянуты.
 */
export function packBento(items: readonly BentoItem[], columns: number): BentoCell[] {
  const dense = packDense(items, columns);
  const shelves = packShelves(items, columns);
  return dense && heightOf(dense) <= heightOf(shelves) ? dense : shelves;
}

const heightOf = (cells: readonly BentoCell[]) => Math.max(0, ...cells.map((cell) => cell.row + cell.rows));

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

  const height = heightOf(cells);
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

interface Stack {
  cols: number;
  items: BentoItem[];
}

const rowsOf = (stack: Stack) => stack.items.reduce((sum, item) => sum + item.rows, 0);

/**
 * Полки из столбцов: рядом с высокой карточкой низкие той же ширины встают друг под другом.
 * Заполняет сетку всегда: лишняя ширина делится между столбцами, лишняя высота между карточками столбца.
 */
function packShelves(items: readonly BentoItem[], columns: number): BentoCell[] {
  const shelves: Stack[][] = [];
  let free = 0;
  for (const item of items) {
    const cols = Math.min(item.cols, columns);
    const shelf = shelves.at(-1);
    const last = shelf?.at(-1);
    if (shelf && last?.cols === cols && rowsOf(last) + item.rows <= Math.max(...shelf.map(rowsOf))) {
      last.items.push(item);
    } else if (shelf && cols <= free) {
      shelf.push({ cols, items: [item] });
      free -= cols;
    } else {
      shelves.push([{ cols, items: [item] }]);
      free = columns - cols;
    }
  }

  let shelfRow = 0;
  return shelves.flatMap((shelf) => {
    const height = Math.max(...shelf.map(rowsOf));
    const widths = share(shelf.map((stack) => stack.cols), columns);
    let col = 0;
    const cells = shelf.flatMap((stack, index) => {
      const cols = widths[index] ?? stack.cols;
      const heights = share(stack.items.map((item) => item.rows), height);
      let row = shelfRow;
      const placed = stack.items.map((item, place) => {
        const rows = heights[place] ?? item.rows;
        const cell = { ...item, cols, rows, col, row };
        row += rows;
        return cell;
      });
      col += cols;
      return placed;
    });
    shelfRow += height;
    return cells;
  });
}

/** Добавляет поровну, чтобы сумма стала `total`. */
function share(sizes: readonly number[], total: number): number[] {
  const extra = total - sizes.reduce((sum, size) => sum + size, 0);
  return sizes.map((size, index) => size + Math.floor(extra / sizes.length) + (index < extra % sizes.length ? 1 : 0));
}
