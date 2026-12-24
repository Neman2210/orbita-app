import type { Rectangle } from 'electron';
import { packBento } from '../../src/app/widgets/packBento.ts';
import type { DesktopWidgetSize } from '../../src/platform/types.ts';

/**
 * Сетка рабочего стола: чистая логика без Electron. Место и размер виджета это клетки, пиксели считаются только при показе.
 *
 * Клетка не меньше 112×90, промежуток 14. Меньше нельзя: S из 2×2 клеток получается 238×194, а при меньшем размере
 * содержимое обрезается. Сколько клеток поместится, столько и есть, а остаток поровну растягивает их. Поэтому поля
 * у краёв и промежутки одинаковые на любом мониторе и при любом масштабе Windows.
 */
export interface Cell {
  col: number;
  row: number;
  cols: number;
  rows: number;
}

export interface Grid {
  cols: number;
  rows: number;
  cell: { width: number; height: number };
  /** Левый верхний угол первой клетки на экране. */
  origin: { x: number; y: number };
}

export interface Entry {
  id: string;
  size: DesktopWidgetSize;
  cell: Cell;
}

/** Промежуток между карточками, тот же, что `--gap` в сетке «Сегодня». */
export const gap = 14;
const least = { width: 112, height: 90 };

/**
 * Сколько клеток занимает размер. Ширины складываются: S+S+S = M+M = S+L = XL, высоты так же: S+S = L = XL, S+S+S = M+M.
 */
export const spans: Record<DesktopWidgetSize, { cols: number; rows: number }> = {
  S: { cols: 2, rows: 2 },
  M: { cols: 3, rows: 3 },
  L: { cols: 4, rows: 4 },
  XL: { cols: 6, rows: 4 },
};
/** До скольких клеток размер можно растянуть мышью: дальше выгоднее взять следующий. */
export const largest: typeof spans = {
  S: { cols: 4, rows: 3 },
  M: { cols: 5, rows: 5 },
  L: { cols: 7, rows: 8 },
  XL: { cols: 12, rows: 9 },
};

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));

/** Не меньше 6×4 клеток: на самом маленьком экране (1366×768 при 175%) помещается хотя бы один XL. */
export function gridOf(area: Rectangle): Grid {
  const cols = Math.max(spans.XL.cols, Math.floor((area.width - gap) / (least.width + gap)));
  const rows = Math.max(spans.XL.rows, Math.floor((area.height - gap) / (least.height + gap)));
  const width = Math.max(1, Math.floor((area.width - gap * (cols + 1)) / cols));
  const height = Math.max(1, Math.floor((area.height - gap * (rows + 1)) / rows));
  return {
    cols,
    rows,
    cell: { width, height },
    // Пиксели, которые не поделились на клетки, делятся между полями у краёв.
    origin: {
      x: area.x + Math.floor((area.width - cols * (width + gap) + gap) / 2),
      y: area.y + Math.floor((area.height - rows * (height + gap) + gap) / 2),
    },
  };
}

export const boundsOf = ({ cell: { width, height }, origin }: Grid, { col, row, cols, rows }: Cell): Rectangle => ({
  x: origin.x + col * (width + gap),
  y: origin.y + row * (height + gap),
  width: cols * (width + gap) - gap,
  height: rows * (height + gap) - gap,
});

/** То же место в клетках, дробное: по нему видно, какая клетка ближе. */
export const cellAt = ({ cell: { width, height }, origin }: Grid, bounds: Rectangle): Cell => ({
  col: (bounds.x - origin.x) / (width + gap),
  row: (bounds.y - origin.y) / (height + gap),
  cols: (bounds.width + gap) / (width + gap),
  rows: (bounds.height + gap) / (height + gap),
});

export const isOverlapping = (a: Cell, b: Cell): boolean =>
  a.col < b.col + b.cols && b.col < a.col + a.cols && a.row < b.row + b.rows && b.row < a.row + a.rows;
export const isInside = (cell: Cell, grid: Pick<Grid, 'cols' | 'rows'>): boolean =>
  cell.col >= 0 && cell.row >= 0 && cell.col + cell.cols <= grid.cols && cell.row + cell.rows <= grid.rows;
const isFree = (cell: Cell, taken: readonly Cell[], grid: Grid) => isInside(cell, grid) && !taken.some((other) => isOverlapping(cell, other));

/** Размер в клетках в пределах своего размера и монитора. */
export function fitSpan(size: DesktopWidgetSize, { cols, rows }: { cols: number; rows: number }, grid: Grid): { cols: number; rows: number } {
  const [min, max] = [spans[size], largest[size]];
  return {
    cols: clamp(Math.round(cols), min.cols, Math.min(max.cols, grid.cols)),
    rows: clamp(Math.round(rows), min.rows, Math.min(max.rows, grid.rows)),
  };
}

/** Свободное место, ближайшее к желаемому. `wanted` может быть дробным. */
export function nearestFree(wanted: Cell, taken: readonly Cell[], grid: Grid): Cell | null {
  let best: Cell | null = null;
  let shortest = Infinity;
  for (let row = 0; row + wanted.rows <= grid.rows; row++) {
    for (let col = 0; col + wanted.cols <= grid.cols; col++) {
      const distance = Math.hypot((col - wanted.col) * (grid.cell.width + gap), (row - wanted.row) * (grid.cell.height + gap));
      const cell = { ...wanted, col, row };
      if (distance >= shortest - 0.001 || !isFree(cell, taken, grid)) continue;
      best = cell;
      shortest = distance;
    }
  }
  return best;
}

/** Место для нового виджета: сверху вниз от правого края, слева обычно лежат значки Windows. */
export function firstFree(size: DesktopWidgetSize, taken: readonly Cell[], grid: Grid): Cell | null {
  const span = spans[size];
  for (let col = grid.cols - span.cols; col >= 0; col--) {
    for (let row = 0; row + span.rows <= grid.rows; row++) {
      const cell = { col, row, ...span };
      if (isFree(cell, taken, grid)) return cell;
    }
  }
  return null;
}

export interface Moved {
  cell: Cell;
  /** Сосед такого же размера, с которым виджет поменялся местами. */
  swapped: string | null;
}

/**
 * Куда встанет отпущенный виджет. Соседи с места не сходят: виджет идёт в ближайшее свободное, своё прежнее тоже свободно.
 * Одно исключение: положили на соседа такого же размера, и они меняются местами.
 */
export function drop(from: Cell, wanted: Cell, others: readonly Entry[], grid: Grid): Moved {
  const middle = { col: wanted.col + from.cols / 2, row: wanted.row + from.rows / 2 };
  const under = others.find(
    ({ cell }) =>
      cell.cols === from.cols &&
      cell.rows === from.rows &&
      Math.abs(cell.col + cell.cols / 2 - middle.col) < cell.cols / 2 &&
      Math.abs(cell.row + cell.rows / 2 - middle.row) < cell.rows / 2,
  );
  if (under) return { cell: under.cell, swapped: under.id };
  const taken = others.map(({ cell }) => cell);
  return { cell: nearestFree({ ...wanted, cols: from.cols, rows: from.rows }, taken, grid) ?? from, swapped: null };
}

/** Шаг стрелкой: на клетку, а если там сосед, то за него или на его место. Некуда: остаётся. */
export function step(from: Cell, by: { cols: number; rows: number }, others: readonly Entry[], grid: Grid): Moved {
  const taken = others.map(({ cell }) => cell);
  for (let times = 1; by.cols !== 0 || by.rows !== 0; times++) {
    const cell = { ...from, col: from.col + by.cols * times, row: from.row + by.rows * times };
    if (!isInside(cell, grid)) break;
    if (isFree(cell, taken, grid)) return { cell, swapped: null };
    const same = others.find(
      (other) => other.cell.col === cell.col && other.cell.row === cell.row && other.cell.cols === cell.cols && other.cell.rows === cell.rows,
    );
    if (same) return { cell, swapped: same.id };
  }
  return { cell: from, swapped: null };
}

/** Новый размер от того же угла. Упёрся в соседа или край: растёт, сколько есть места. */
export function stretch(
  size: DesktopWidgetSize,
  from: Cell,
  wanted: { cols: number; rows: number },
  others: readonly Entry[],
  grid: Grid,
): Cell {
  const min = spans[size];
  const span = fitSpan(size, wanted, grid);
  const taken = others.map(({ cell }) => cell);
  let best = from;
  let nearest = Infinity;
  for (let cols = min.cols; cols <= span.cols; cols++) {
    for (let rows = min.rows; rows <= span.rows; rows++) {
      const missing = span.cols - cols + span.rows - rows;
      const cell = { ...from, cols, rows };
      if (missing >= nearest || !isFree(cell, taken, grid)) continue;
      best = cell;
      nearest = missing;
    }
  }
  return best;
}

const edges = (cells: readonly Cell[]) => ({
  left: Math.min(...cells.map(({ col }) => col)),
  top: Math.min(...cells.map(({ row }) => row)),
  right: Math.max(...cells.map(({ col, cols }) => col + cols)),
  bottom: Math.max(...cells.map(({ row, rows }) => row + rows)),
});

export const hasOverlaps = (cells: readonly Cell[]): boolean =>
  cells.some((cell, index) => cells.slice(index + 1).some((other) => isOverlapping(cell, other)));

/** Уже разложено ровно: прямоугольник без дыр в правом верхнем углу. */
export function isTidy(entries: readonly Entry[], grid: Grid): boolean {
  const cells = entries.map(({ cell }) => cell);
  if (cells.length === 0) return true;
  if (hasOverlaps(cells) || !cells.every((cell) => isInside(cell, grid))) return false;
  if (entries.some(({ size, cell }) => cell.cols < spans[size].cols || cell.rows < spans[size].rows)) return false;
  const { left, top, right, bottom } = edges(cells);
  const filled = cells.reduce((sum, { cols, rows }) => sum + cols * rows, 0);
  return top === 0 && right === grid.cols && filled === (right - left) * bottom;
}

/** Порядок чтения: сверху вниз, в одной строке слева направо. */
const inReadingOrder = (entries: readonly Entry[]) =>
  [...entries].sort((a, b) => a.cell.row - b.cell.row || a.cell.col - b.cell.col || (a.id < b.id ? -1 : 1));

type Placed = Map<string, Cell>;

/**
 * Раскладывает всё плотно, без дыр внутри. Свободное место остаётся слева или снизу, порядок примерно прежний.
 * Карточки могут немного вырасти, чтобы закрыть щели. `null`: столько не помещается.
 * Ровная раскладка не меняется, поэтому повторное нажатие ничего не двигает.
 */
export function arrange(entries: readonly Entry[], grid: Grid): Placed | null {
  if (isTidy(entries, grid)) return new Map(entries.map(({ id, cell }) => [id, cell]));
  const sizes = new Map(entries.map(({ id, size }) => [id, size]));
  const reading = inReadingOrder(entries);
  const largeFirst = [...reading].sort(
    (a, b) => spans[b.size].rows - spans[a.size].rows || spans[b.size].cols - spans[a.size].cols,
  );
  for (const order of [reading, largeFirst]) {
    let best: Placed | null = null;
    let lowest = Infinity;
    const widest = Math.max(...order.map(({ size }) => spans[size].cols));
    for (let width = grid.cols; width >= widest; width--) {
      const cells = packBento(order.map(({ id, size }) => ({ id, ...spans[size] })), width);
      if (edges(cells).bottom > grid.rows) continue;
      const filled = fill(cells, sizes, grid);
      const price = priceOf(filled, sizes, grid);
      if (price >= lowest) continue;
      lowest = price;
      const { right } = edges(filled);
      best = new Map(filled.map(({ id, col, row, cols, rows }) => [id, { col: col + grid.cols - right, row, cols, rows }]));
    }
    if (best) return best;
  }
  return null;
}

type Named = Cell & { id: string };
type Sizes = ReadonlyMap<string, DesktopWidgetSize>;

/** Небольшой остаток до края монитора раздаётся карточкам: полоска в одну клетку ни на что не годится. */
function fill(cells: readonly Named[], sizes: Sizes, grid: Grid): Named[] {
  let filled = [...cells];
  const { bottom } = edges(filled);
  if (grid.rows - bottom <= Math.max(1, bottom / 3)) {
    for (let left = grid.rows - bottom; left > 0; left--) filled = widen(filled, sizes, 'row', 'rows');
  }
  if (grid.cols - edges(filled).right === 1) filled = widen(filled, sizes, 'col', 'cols');
  return filled;
}

/** Повторяет одну линию клеток: карточки на ней растут, следующие сдвигаются. Дыр от этого не появляется. */
function widen(cells: readonly Named[], sizes: Sizes, at: 'row' | 'col', span: 'rows' | 'cols'): Named[] {
  const end = Math.max(...cells.map((cell) => cell[at] + cell[span]));
  const options = Array.from({ length: end }, (_, line) =>
    cells.map((cell) => {
      if (cell[at] > line) return { ...cell, [at]: cell[at] + 1 };
      return cell[at] + cell[span] > line ? { ...cell, [span]: cell[span] + 1 } : cell;
    }),
  );
  return options.reduce((best, next) => (strain(next, sizes) < strain(best, sizes) ? next : best));
}

/** Насколько карточки растянуты сверх своего размера. Больше допустимого для размера стоит дорого. */
const strain = (cells: readonly Named[], sizes: Sizes) =>
  cells.reduce((sum, { id, cols, rows }) => {
    const size = sizes.get(id) ?? 'S';
    const [base, max] = [spans[size], largest[size]];
    const over = Math.max(0, cols - max.cols) + Math.max(0, rows - max.rows);
    return sum + ((cols * rows) / (base.cols * base.rows) - 1) ** 2 + over * 5;
  }, 0);

function priceOf(cells: readonly Named[], sizes: Sizes, grid: Grid): number {
  const { right, bottom } = edges(cells);
  // Свободное место должно быть с одного края, а не углом.
  const corner = right < grid.cols && bottom < grid.rows ? 1 : 0;
  return strain(cells, sizes) + corner;
}

/** Где виджет стоял: в клетках своей сетки или в пикселях старой версии (`cols: 0`). */
export interface Wish {
  id: string;
  size: DesktopWidgetSize;
  /** `null`: на этом мониторе ещё не стоял. Место дробное, если пришло из пикселей. */
  cell: Cell | null;
  /** Сетка, для которой записано место. */
  from: Pick<Grid, 'cols' | 'rows'>;
}

const isWhole = (cell: Cell) => [cell.col, cell.row, cell.cols, cell.rows].every(Number.isInteger);
const isSameGrid = (a: Wish['from'], b: Wish['from']) => a.cols === b.cols && a.rows === b.rows;

/**
 * Клетки всех виджетов монитора, без наложений. Записанные для этой сетки стоят как есть.
 * Сетка другая (разрешение, масштаб, чужой монитор): вся группа переезжает целиком, не поместилась целиком, раскладывается
 * заново в том же порядке. `null` у виджета: места на этом мониторе нет совсем.
 */
export function settle(wishes: readonly Wish[], grid: Grid): Map<string, Cell | null> {
  const placed: Entry[] = [];
  const put = ({ id, size }: Wish, cell: Cell) => void placed.push({ id, size, cell });
  const taken = () => placed.map(({ cell }) => cell);

  const [first] = wishes;
  const moved = first && !isSameGrid(first.from, grid) && wishes.every(({ from }) => isSameGrid(from, first.from)) && moveGroup(wishes, first.from, grid);
  if (moved) return moved;

  const rest: Wish[] = [];
  for (const wish of wishes) {
    const { cell, from } = wish;
    if (cell && isSameGrid(from, grid) && isWhole(cell) && isFree(cell, taken(), grid)) put(wish, cell);
    else rest.push(wish);
  }
  const wanted = rest
    .map((wish) => {
      const cell = wish.cell ?? { col: grid.cols, row: 0, cols: 0, rows: 0 };
      const span = fitSpan(wish.size, cell, grid);
      const scale = (at: number, whole: number, now: number) => (whole === now ? at : (at / whole) * now);
      return { wish, cell: { ...span, col: scale(cell.col, wish.from.cols, grid.cols), row: scale(cell.row, wish.from.rows, grid.rows) } };
    })
    // По половине клетки: чуть кривой ряд всё равно ряд.
    .sort((a, b) => Math.round(a.cell.row) - Math.round(b.cell.row) || a.cell.col - b.cell.col || (a.wish.id < b.wish.id ? -1 : 1));
  const homeless: typeof wanted = [];
  for (const one of wanted) {
    const cell = nearestFree(one.cell, taken(), grid) ?? nearestFree({ ...one.cell, ...spans[one.wish.size] }, taken(), grid);
    if (cell) put(one.wish, cell);
    else homeless.push(one);
  }
  if (homeless.length > 0) {
    const all = arrange([...placed, ...homeless.map(({ wish, cell }) => ({ ...wish, cell }))], grid);
    if (all) return all;
  }
  return new Map([...placed.map(({ id, cell }) => [id, cell] as const), ...homeless.map(({ wish }) => [wish.id, null] as const)]);
}

/** Группа целиком, на той же стороне экрана. Если сжать её нельзя, раскладывается заново. */
function moveGroup(wishes: readonly Wish[], from: Wish['from'], grid: Grid): Placed | null {
  const entries = wishes.flatMap(({ id, size, cell }) => (cell && isWhole(cell) ? [{ id, size, cell }] : []));
  const cells = entries.map(({ cell }) => cell);
  if (entries.length !== wishes.length || hasOverlaps(cells) || !cells.every((cell) => isInside(cell, from))) return null;
  const { left, top, right, bottom } = edges(cells);
  const shift = (start: number, end: number, whole: number, now: number) => {
    const free = whole - (end - start);
    return Math.round((free === 0 ? 0 : start / free) * (now - (end - start))) - start;
  };
  if (right - left > grid.cols || bottom - top > grid.rows) return arrange(entries, grid);
  const by = { col: shift(left, right, from.cols, grid.cols), row: shift(top, bottom, from.rows, grid.rows) };
  return new Map(entries.map(({ id, cell }) => [id, { ...cell, col: cell.col + by.col, row: cell.row + by.row }]));
}
