import type { Rectangle } from 'electron';
import { todayPage, type DesktopWidgetSize, type WidgetShift } from '../../src/platform/types.ts';
import {
  arrange,
  boundsOf,
  cellAt,
  drop,
  firstFree,
  gridOf,
  nearestFree,
  settle,
  spans,
  step,
  stretch,
  type Cell,
  type Entry,
  type Grid,
  type Moved,
  type Wish,
} from './grid.ts';

/** Место в пикселях от угла рабочей области: страница «Сегодня» и файлы до появления сетки. */
export interface PixelPlace extends Rectangle {
  /** Название монитора: после переподключения Windows может дать ему другой номер. */
  label: string;
}

/** Место виджета в клетках. */
export interface CellPlace extends Cell {
  /** Сколько клеток было на мониторе: при другом разрешении место считается заново. */
  grid: Pick<Grid, 'cols' | 'rows'>;
  label: string;
}

export type Place = PixelPlace | CellPlace;

export interface Screen {
  id: string;
  label: string;
  primary: boolean;
  workArea: Rectangle;
}

export interface Placement {
  id: string;
  widget: string;
  size: DesktopWidgetSize;
  /** Монитор, который выбрал владелец. Не меняется, пока он отключён. */
  home: string;
  /** Своё место на каждом мониторе, где виджет хоть раз поставили. */
  places: Record<string, Place>;
}

/** Больше любого монитора: при показе обрезается по рабочей области, поэтому новое разрешение страница тоже займёт целиком. */
const whole = 20_000;
/** Наименьшая страница «Сегодня»: узкая колонка. */
const leastPage = { width: 390, height: 320 };
/** Обычные размеры окон до появления сетки: по ним видно, во сколько раз владелец их растянул. */
const oldSizes: Record<DesktopWidgetSize, { width: number; height: number }> = {
  S: { width: 320, height: 200 },
  M: { width: 400, height: 300 },
  L: { width: 460, height: 460 },
  XL: { width: 860, height: 440 },
};

export const isPage = ({ widget }: Pick<Placement, 'widget'>): boolean => widget === todayPage;
const isCells = (place: Place): place is CellPlace => 'grid' in place;

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));

/** `home` приходит из файла: «constructor» нашёлся бы у любого объекта. */
const placeOn = (places: Placement['places'], id: string): Place | undefined => (Object.hasOwn(places, id) ? places[id] : undefined);

/** Монитор владельца: тот же номер, а если номер сменился, единственный монитор с тем же названием. */
export function homeScreen({ home, places }: Pick<Placement, 'home' | 'places'>, screens: readonly Screen[]): Screen | undefined {
  const label = placeOn(places, home)?.label;
  const namesakes = label ? screens.filter((screen) => screen.label === label) : [];
  return screens.find(({ id }) => id === home) ?? (namesakes.length === 1 ? namesakes[0] : undefined);
}

function fitPage(place: Rectangle, { workArea }: Screen): Rectangle {
  const width = Math.min(place.width, workArea.width);
  const height = Math.min(place.height, workArea.height);
  return {
    x: workArea.x + clamp(place.x, 0, workArea.width - width),
    y: workArea.y + clamp(place.y, 0, workArea.height - height),
    width,
    height,
  };
}

/** Где окно сейчас. */
export interface Spot {
  screen: Screen;
  grid: Grid;
  /** Каким размером показан: на тесном мониторе крупный виджет становится меньше, выбранный размер при этом не забыт. */
  size: DesktopWidgetSize;
  /** `null` у страницы «Сегодня» и у виджета, которому не хватило места. */
  cell: Cell | null;
  /** `null`: места на мониторе нет, окно не показывается. */
  bounds: Rectangle | null;
}

function wishOf(item: Placement, screen: Screen, grid: Grid): Wish {
  const { id, size } = item;
  const place = placeOn(item.places, screen.id) ?? placeOn(item.places, item.home);
  if (!place) return { id, size, cell: null, from: grid };
  if (isCells(place)) {
    const { col, row, cols, rows } = place;
    return { id, size, cell: { col, row, cols, rows }, from: place.grid };
  }
  const old = oldSizes[size];
  const { col, row } = cellAt(grid, { ...place, x: place.x + screen.workArea.x, y: place.y + screen.workArea.y });
  const span = { cols: (place.width / old.width) * spans[size].cols, rows: (place.height / old.height) * spans[size].rows };
  // Дробь нарочно остаётся и у ровного места: оно всё равно выбрано не по сетке.
  return { id, size, cell: { col: col + 1e-6, row, ...span }, from: grid };
}

const smaller: Partial<Record<DesktopWidgetSize, DesktopWidgetSize>> = { XL: 'L', L: 'M', M: 'S' };

/** Наибольший размер не больше выбранного, который помещается в эти клетки. */
function sizeIn(cell: Cell, size: DesktopWidgetSize): DesktopWidgetSize {
  const next = smaller[size];
  const fits = cell.cols >= spans[size].cols && cell.rows >= spans[size].rows;
  return fits || !next ? size : sizeIn(cell, next);
}

/** Клетки виджетов монитора. Не помещаются все: крупные уступают размер, начиная с тех, кому места не хватило. */
function settleAll(wishes: readonly Wish[], grid: Grid): Map<string, Cell | null> {
  const cells = settle(wishes, grid);
  const homeless = wishes.filter(({ id }) => cells.get(id) === null);
  if (homeless.length === 0) return cells;
  const reduced = [...homeless, ...wishes.filter(({ size }) => size === 'XL'), ...wishes].find(({ size }) => smaller[size]);
  if (!reduced) return cells;
  const size = smaller[reduced.size] ?? reduced.size;
  const next = { ...reduced, size, cell: reduced.cell && { ...reduced.cell, ...spans[size] } };
  return settleAll(wishes.map((wish) => (wish === reduced ? next : wish)), grid);
}

/**
 * Где стоят все окна. Сохранённые места здесь не меняются: вернётся монитор или прежнее разрешение, вернётся и раскладка.
 */
export function layoutOf(items: readonly Placement[], screens: readonly Screen[]): Map<string, Spot> {
  const spots = new Map<string, Spot>();
  const fallback = screens.find(({ primary }) => primary) ?? screens[0];
  if (!fallback) return spots;
  const screenOf = (item: Placement) => homeScreen(item, screens) ?? fallback;
  for (const screen of screens) {
    const grid = gridOf(screen.workArea);
    const here = items.filter((item) => screenOf(item).id === screen.id);
    for (const item of here.filter(isPage)) {
      const place = placeOn(item.places, screen.id);
      // На чужом мониторе страница занимает его целиком, а не место, подобранное под свой.
      const own = place && !isCells(place) ? place : { x: 0, y: 0, width: whole, height: whole };
      spots.set(item.id, { screen, grid, size: item.size, cell: null, bounds: fitPage(own, screen) });
    }
    const widgets = here.filter((item) => !isPage(item));
    const cells = settleAll(widgets.map((item) => wishOf(item, screen, grid)), grid);
    for (const { id, size } of widgets) {
      const cell = cells.get(id) ?? null;
      spots.set(id, { screen, grid, size: cell ? sizeIn(cell, size) : size, cell, bounds: cell && boundsOf(grid, cell) });
    }
  }
  return spots;
}

/**
 * Записывает раскладку монитора в клетках целиком: после правки одного виджета остальные остаются там, где их видно.
 * `cells`: новые места. У виджета, чей монитор отключён, свой монитор не меняется.
 */
function write<T extends Placement>(items: readonly T[], screen: Screen, cells: ReadonlyMap<string, Cell | null>, spots: ReadonlyMap<string, Spot>): T[] {
  const { cols, rows } = gridOf(screen.workArea);
  return items.map((item) => {
    const spot = spots.get(item.id);
    const cell = cells.get(item.id) ?? (spot?.screen.id === screen.id ? spot.cell : null);
    if (!cell || isPage(item)) return item;
    return { ...item, places: { ...item.places, [screen.id]: { ...cell, grid: { cols, rows }, label: screen.label } } };
  });
}

const entriesOn = (items: readonly Placement[], screen: Screen, spots: ReadonlyMap<string, Spot>, except?: string): Entry[] =>
  items.flatMap(({ id }) => {
    const spot = spots.get(id);
    return id !== except && spot?.cell && spot.screen.id === screen.id ? [{ id, size: spot.size, cell: spot.cell }] : [];
  });

/**
 * Все виджеты в клетках подключённых мониторов, ровно там, где их видно. Так переводится файл, записанный до появления сетки,
 * и так начинается любая правка: иначе перенос одного виджета сдвинул бы соседей, чьё место посчитано для другого разрешения.
 */
export function toCells<T extends Placement>(items: readonly T[], screens: readonly Screen[]): T[] {
  const spots = layoutOf(items, screens);
  return screens.reduce<T[]>((all, screen) => write(all, screen, new Map(), spots), [...items]);
}

/** Страница на всю рабочую область. */
export const onWholeScreen = <T extends Placement>(item: T, { id, label }: Screen): T => ({
  ...item,
  home: id,
  places: { ...item.places, [id]: { x: 0, y: 0, width: whole, height: whole, label } },
});

const overlap = (a: Rectangle, b: Rectangle) =>
  Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));

/** Окно под мышью: едет за ней по пикселям. Место в клетках получает, когда отпустят. */
export function dragged(item: Placement, spot: Spot, start: Rectangle, { mode, dx, dy }: WidgetShift): Rectangle {
  if (mode === 'move') return { ...start, x: Math.round(start.x + dx), y: Math.round(start.y + dy) };
  const { workArea: area } = spot.screen;
  const least = isPage(item) ? leastPage : boundsOf(spot.grid, { col: 0, row: 0, ...spans[spot.size] });
  const right = start.x + start.width;
  const within = (value: number, min: number, max: number) => Math.round(clamp(value, Math.min(min, max), max));
  if (mode === 'left') {
    const width = within(start.width - dx, least.width, right - area.x);
    return { ...start, x: right - width, width };
  }
  return {
    ...start,
    // За край монитора не вытянуть: иначе страница отъехала бы от другого края.
    width: within(start.width + dx, least.width, area.x + area.width - start.x),
    height: within(start.height + dy, least.height, area.y + area.height - start.y),
  };
}

export interface Landing extends Moved {
  screen: Screen;
  bounds: Rectangle;
}

/** Куда встанет виджет, если отпустить его здесь. По этому же месту рисуется тень. `null`: стоять ему негде. */
export function landing(items: readonly Placement[], id: string, bounds: Rectangle, mode: WidgetShift['mode'], screens: readonly Screen[]): Landing | null {
  const spots = layoutOf(items, screens);
  const spot = spots.get(id);
  const item = items.find((one) => one.id === id);
  if (!item || !spot?.cell) return null;
  if (mode !== 'move') {
    const cell = stretch(spot.size, spot.cell, cellAt(spot.grid, bounds), entriesOn(items, spot.screen, spots, id), spot.grid);
    return { screen: spot.screen, cell, swapped: null, bounds: boundsOf(spot.grid, cell) };
  }
  const screen = screens.reduce((best, next) => (overlap(next.workArea, bounds) > overlap(best.workArea, bounds) ? next : best), spot.screen);
  const grid = gridOf(screen.workArea);
  const others = entriesOn(items, screen, spots, id);
  const wanted = cellAt(grid, bounds);
  if (screen.id === spot.screen.id) {
    const moved = drop(spot.cell, wanted, others, grid);
    return { ...moved, screen, bounds: boundsOf(grid, moved.cell) };
  }
  const taken = others.map(({ cell }) => cell);
  const cell = nearestFree({ ...spot.cell, col: wanted.col, row: wanted.row }, taken, grid) ?? nearestFree({ ...wanted, ...spans[spot.size] }, taken, grid);
  // На том мониторе тесно: виджет возвращается на своё место.
  return cell ? { screen, cell, swapped: null, bounds: boundsOf(grid, cell) } : { screen: spot.screen, cell: spot.cell, swapped: null, bounds: boundsOf(spot.grid, spot.cell) };
}

function land<T extends Placement>(items: readonly T[], id: string, { screen, cell, swapped }: Omit<Landing, 'bounds'>, screens: readonly Screen[]): T[] {
  const spots = layoutOf(items, screens);
  const from = spots.get(id)?.cell;
  const cells = new Map([[id, cell]]);
  if (swapped && from) cells.set(swapped, from);
  return write(toCells(items, screens), screen, cells, spots).map((item) =>
    // Пока свой монитор отключён, он остаётся своим.
    item.id === id && homeScreen(item, screens) ? { ...item, home: screen.id } : item,
  );
}

/** Место после правки мышью: виджет встаёт в клетки, страница остаётся там, где отпустили. */
export function put<T extends Placement>(items: readonly T[], id: string, bounds: Rectangle, mode: WidgetShift['mode'], screens: readonly Screen[]): T[] {
  const item = items.find((one) => one.id === id);
  if (!item) return [...items];
  if (!isPage(item)) {
    const place = landing(items, id, bounds, mode, screens);
    return place ? land(items, id, place, screens) : [...items];
  }
  const now = layoutOf(items, screens).get(id);
  if (!now) return [...items];
  const screen = screens.reduce((best, next) => (overlap(next.workArea, bounds) > overlap(best.workArea, bounds) ? next : best), now.screen);
  const { x, y } = screen.workArea;
  const placed = fitPage({ ...bounds, x: bounds.x - x, y: bounds.y - y }, screen);
  const place = { ...placed, x: placed.x - x, y: placed.y - y, label: screen.label };
  const home = homeScreen(item, screens) ? screen.id : item.home;
  return items.map((one) => (one.id === id ? { ...one, home, places: { ...one.places, [screen.id]: place } } : one));
}

/** Стрелка: виджет на клетку, страница на `dx` и `dy` пикселей. */
export function nudge<T extends Placement>(items: readonly T[], id: string, by: WidgetShift, screens: readonly Screen[]): T[] {
  const spots = layoutOf(items, screens);
  const spot = spots.get(id);
  const item = items.find((one) => one.id === id);
  if (!item || !spot?.bounds) return [...items];
  if (!spot.cell || !by.cells) return put(items, id, dragged(item, spot, spot.bounds, by), by.mode, screens);
  const others = entriesOn(items, spot.screen, spots, id);
  const moved =
    by.mode === 'move'
      ? step(spot.cell, { cols: Math.sign(by.dx), rows: Math.sign(by.dy) }, others, spot.grid)
      : { cell: stretch(spot.size, spot.cell, { cols: spot.cell.cols + by.dx, rows: spot.cell.rows + by.dy }, others, spot.grid), swapped: null };
  return land(items, id, { ...moved, screen: spot.screen }, screens);
}

/** Владелец сам выбрал другой монитор. `null`: там нет места. */
export function moveToScreen<T extends Placement>(items: readonly T[], id: string, target: string, screens: readonly Screen[]): T[] | null {
  const screen = screens.find((one) => one.id === target);
  const spots = layoutOf(items, screens);
  const spot = spots.get(id);
  const item = items.find((one) => one.id === id);
  if (!screen || !item || !spot || spot.screen.id === target) return [...items];
  if (isPage(item)) {
    return items.map((one) => (one.id === id ? (placeOn(one.places, target) ? { ...one, home: target } : onWholeScreen(one, screen)) : one));
  }
  const grid = gridOf(screen.workArea);
  const taken = entriesOn(items, screen, spots).map(({ cell }) => cell);
  const known = placeOn(item.places, target);
  const cell =
    known && isCells(known) && known.grid.cols === grid.cols && known.grid.rows === grid.rows
      ? nearestFree({ col: known.col, row: known.row, cols: known.cols, rows: known.rows }, taken, grid)
      : firstFree(item.size, taken, grid);
  if (!cell) return null;
  return write(toCells(items, screens), screen, new Map([[id, cell]]), spots).map((one) => (one.id === id ? { ...one, home: target } : one));
}

/** Другой размер: от того же угла, а не помещается, рядом. `null`: места нет. */
export function withSize<T extends Placement>(items: readonly T[], id: string, size: DesktopWidgetSize, screens: readonly Screen[]): T[] | null {
  const spots = layoutOf(items, screens);
  const spot = spots.get(id);
  const item = items.find((one) => one.id === id);
  if (!item || !spot || isPage(item) || spot.size === size) return [...items];
  const taken = entriesOn(items, spot.screen, spots, id).map(({ cell }) => cell);
  const cell = nearestFree({ ...(spot.cell ?? { col: spot.grid.cols, row: 0 }), ...spans[size] }, taken, spot.grid);
  if (!cell) return null;
  // На остальных мониторах угол прежний, а размер уже новый.
  const resized = toCells(items, screens).map((one) => {
    if (one.id !== id) return one;
    const places = Object.fromEntries(Object.entries(one.places).map(([key, place]) => [key, isCells(place) ? { ...place, ...spans[size] } : place]));
    return { ...one, size, places };
  });
  return write(resized, spot.screen, new Map([[id, cell]]), spots);
}

/** Новый виджет на свободном месте. `null`: места нет. */
export function withNew<T extends Placement>(items: readonly T[], item: T, screen: Screen, screens: readonly Screen[]): T[] | null {
  if (isPage(item)) return [...items, onWholeScreen(item, screen)];
  const spots = layoutOf(items, screens);
  const cell = firstFree(item.size, entriesOn(items, screen, spots).map((one) => one.cell), gridOf(screen.workArea));
  return cell && write([...toCells(items, screens), { ...item, home: screen.id }], screen, new Map([[item.id, cell]]), spots);
}

/** «Разложить ровно» на каждом мониторе. `extra`: новый виджет, которому не хватило места. `null`: всё не помещается. */
export function tidied<T extends Placement>(items: readonly T[], screens: readonly Screen[], extra?: T): T[] | null {
  const spots = layoutOf(items, screens);
  let next = extra ? [...items, extra] : [...items];
  for (const screen of screens) {
    const grid = gridOf(screen.workArea);
    const last = { col: grid.cols, row: grid.rows, cols: 0, rows: 0 };
    const all: Entry[] = items.flatMap((item) => {
      const spot = spots.get(item.id);
      return spot?.screen.id === screen.id && !isPage(item) ? [{ id: item.id, size: spot.size, cell: spot.cell ?? last }] : [];
    });
    if (extra?.home === screen.id) all.push({ id: extra.id, size: extra.size, cell: last });
    if (all.length === 0) continue;
    const cells = arrange(all, grid);
    if (!cells) return null;
    next = write(next, screen, cells, spots);
  }
  return next;
}
