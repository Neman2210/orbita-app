import type { Rectangle } from 'electron';
import { todayPage, type DesktopWidgetSize, type WidgetShift } from '../../src/platform/types.ts';
import {
  arrange,
  boundsOf,
  cellAt,
  drop,
  firstFree,
  gridOf,
  isInside,
  isOverlapping,
  largest,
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

type Span = Pick<Cell, 'cols' | 'rows'>;

/** Место вместе с тем, для какой сетки оно записано. */
interface Recorded extends Cell {
  /** Сколько клеток было на мониторе: при другом разрешении место считается заново. */
  grid: Pick<Grid, 'cols' | 'rows'>;
}

/** Место виджета в клетках. */
export interface CellPlace extends Recorded {
  label: string;
  /** Сколько клеток выбрал владелец, если здесь виджет пришлось показать меньше. */
  want?: Span | undefined;
  /** Место на этом же мониторе при другом разрешении, где виджет был в своём размере: вернётся оно, вернётся и место. */
  was?: Recorded | undefined;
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

/** Виджеты, у которых нет маленьких размеров: наименьший разрешённый. Сверяется с реестром тестом. */
const leastSizes: Partial<Record<string, DesktopWidgetSize>> = { 'campus-schedule': 'M' };
export const leastSize = (widget: string): DesktopWidgetSize => (Object.hasOwn(leastSizes, widget) ? leastSizes[widget] : undefined) ?? 'S';

export const isPage = ({ widget }: Pick<Placement, 'widget'>): boolean => widget === todayPage;
const isCells = (place: Place): place is CellPlace => 'grid' in place;
const isSameGrid = (a: Recorded['grid'], b: Recorded['grid']) => a.cols === b.cols && a.rows === b.rows;
/** Не уже и не ниже. */
const covers = (cell: Span, span: Span) => cell.cols >= span.cols && cell.rows >= span.rows;
const atLeast = (cell: Span, span: Span): Span => ({ cols: Math.max(cell.cols, span.cols), rows: Math.max(cell.rows, span.rows) });
const sizeOf = ({ widget, size }: Pick<Placement, 'widget' | 'size'>): DesktopWidgetSize =>
  covers(spans[size], spans[leastSize(widget)]) ? size : leastSize(widget);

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

/** Запись для этой сетки: последняя или отложенная с прежнего разрешения. */
function recall(place: CellPlace, grid: Recorded['grid']): CellPlace {
  const { was, label } = place;
  return was && !isSameGrid(place.grid, grid) && isSameGrid(was.grid, grid) ? { ...was, label } : place;
}

/** Окно в пикселях старой версии: во сколько раз владелец его растянул. */
function oldSpan(size: DesktopWidgetSize, { width, height }: PixelPlace): Span {
  const old = oldSizes[size];
  return { cols: (width / old.width) * spans[size].cols, rows: (height / old.height) * spans[size].rows };
}

/** Сколько клеток выбрал владелец. Тесный монитор показывает меньше, выбор от этого не меняется. */
function chosenSpan(size: DesktopWidgetSize, place: Place | undefined): Span {
  if (!place) return spans[size];
  if (isCells(place)) return atLeast(place.want ?? place, spans[size]);
  const { cols, rows } = oldSpan(size, place);
  const most = largest[size];
  return atLeast({ cols: Math.min(Math.round(cols), most.cols), rows: Math.min(Math.round(rows), most.rows) }, spans[size]);
}

interface Want extends Wish {
  want: Span;
  least: DesktopWidgetSize;
}

function wishOf(item: Placement, screen: Screen, grid: Grid): Want {
  const { id } = item;
  const size = sizeOf(item);
  const least = leastSize(item.widget);
  const found = placeOn(item.places, screen.id) ?? placeOn(item.places, item.home);
  if (!found) return { id, size, least, want: spans[size], cell: null, from: grid };
  if (isCells(found)) {
    const place = recall(found, grid);
    const want = chosenSpan(size, place);
    const { col, row } = place;
    // Другая сетка: может хватить места на выбранный размер.
    if (!isSameGrid(place.grid, grid)) return { id, size, least, want, cell: { col, row, ...want }, from: place.grid };
    // Та же: где видели, там и стоит, даже уменьшенным.
    const cell = { col, row, ...atLeast(place, spans[least]) };
    return { id, size: sizeIn(cell, size), least, want, cell, from: place.grid };
  }
  const { col, row } = cellAt(grid, { ...found, x: found.x + screen.workArea.x, y: found.y + screen.workArea.y });
  // Дробь нарочно остаётся и у ровного места: оно всё равно выбрано не по сетке.
  return { id, size, least, want: chosenSpan(size, found), cell: { col: col + 1e-6, row, ...oldSpan(size, found) }, from: grid };
}

const smaller: Partial<Record<DesktopWidgetSize, DesktopWidgetSize>> = { XL: 'L', L: 'M', M: 'S' };

/** Наибольший размер не больше выбранного, который помещается в эти клетки. */
function sizeIn(cell: Cell, size: DesktopWidgetSize): DesktopWidgetSize {
  const next = smaller[size];
  return covers(cell, spans[size]) || !next ? size : sizeIn(cell, next);
}

/** Клетки виджетов монитора. Не помещаются все: крупные уступают размер, начиная с тех, кому места не хватило. */
function settleAll(wishes: readonly Want[], grid: Grid): Map<string, Cell | null> {
  const cells = settle(wishes, grid);
  const homeless = wishes.filter(({ id }) => cells.get(id) === null);
  if (homeless.length === 0) return cells;
  const reduced = [...homeless, ...wishes.filter(({ size }) => size === 'XL'), ...wishes].find(({ size, least }) => size !== least && smaller[size]);
  if (!reduced) return cells;
  const size = smaller[reduced.size] ?? reduced.size;
  const next = { ...reduced, size, cell: reduced.cell && { ...reduced.cell, ...spans[size] } };
  return settleAll(wishes.map((wish) => (wish === reduced ? next : wish)), grid);
}

/** Уменьшенный возвращается к выбранному размеру, как только вокруг него освободилось. Соседи не двигаются. */
function grow(wishes: readonly Want[], cells: Map<string, Cell | null>, grid: Grid): Map<string, Cell | null> {
  for (const { id, want } of wishes) {
    const cell = cells.get(id);
    if (!cell) continue;
    const span = atLeast({ cols: Math.min(want.cols, grid.cols), rows: Math.min(want.rows, grid.rows) }, cell);
    if (covers(cell, span)) continue;
    const others = [...cells].flatMap(([other, taken]) => (other !== id && taken ? [taken] : []));
    const around = Array.from({ length: span.rows - cell.rows + 1 }, (_, up) =>
      Array.from({ length: span.cols - cell.cols + 1 }, (_, left) => ({ col: cell.col - left, row: cell.row - up, ...span })),
    ).flat();
    const free = around.find((next) => isInside(next, grid) && !others.some((other) => isOverlapping(next, other)));
    // Выросший освободить ничего не может, но мог уйти с клеток соседа: проход заново.
    if (free) return grow(wishes, new Map(cells).set(id, free), grid);
  }
  return cells;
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
    const wishes = widgets.map((item) => wishOf(item, screen, grid));
    const cells = grow(wishes, settleAll(wishes, grid), grid);
    for (const item of widgets) {
      const { id } = item;
      const cell = cells.get(id) ?? null;
      const size = sizeOf(item);
      spots.set(id, { screen, grid, size: cell ? sizeIn(cell, size) : size, cell, bounds: cell && boundsOf(grid, cell) });
    }
  }
  return spots;
}

/** Из записей с другой сеткой, где виджет был в своём размере, остаётся самая просторная. */
function roomiest(old: Place | undefined, base: Span, grid: Recorded['grid']): Recorded | undefined {
  if (!old || !isCells(old)) return undefined;
  const { col, row, cols, rows, want, was } = old;
  const own = !want && covers(old, base) ? { col, row, cols, rows, grid: old.grid } : undefined;
  const area = ({ grid: { cols, rows } }: Recorded) => cols * rows;
  return [own, was]
    .flatMap((one) => (one && !isSameGrid(one.grid, grid) ? [one] : []))
    .sort((a, b) => area(b) - area(a))[0];
}

/**
 * Записывает раскладку монитора в клетках целиком: после правки одного виджета остальные остаются там, где их видно.
 * `cells`: новые места. У виджета, чей монитор отключён, свой монитор не меняется.
 * `resized`: этому владелец сам задал новый размер. `tidy`: раскладку построило «Разложить ровно».
 */
function write<T extends Placement>(
  items: readonly T[],
  screen: Screen,
  cells: ReadonlyMap<string, Cell | null>,
  spots: ReadonlyMap<string, Spot>,
  { resized, tidy = false }: { resized?: string | undefined; tidy?: boolean } = {},
): T[] {
  const { cols, rows } = gridOf(screen.workArea);
  const grid = { cols, rows };
  return items.map((item) => {
    const spot = spots.get(item.id);
    const cell = cells.get(item.id) ?? (spot?.screen.id === screen.id ? spot.cell : null);
    if (!cell || isPage(item)) return item;
    const size = sizeOf(item);
    const seen = spot && (placeOn(item.places, spot.screen.id) ?? placeOn(item.places, item.home));
    const chosen = item.id === resized ? cell : chosenSpan(size, seen && isCells(seen) ? recall(seen, spot.grid) : seen);
    const kept = roomiest(placeOn(item.places, screen.id), spans[size], grid);
    const was = kept && item.id === resized ? { ...kept, cols: cell.cols, rows: cell.rows } : kept;
    const want = covers(cell, chosen) || (tidy && covers(cell, spans[size])) ? undefined : { cols: chosen.cols, rows: chosen.rows };
    const place: CellPlace = { col: cell.col, row: cell.row, cols: cell.cols, rows: cell.rows, grid, label: screen.label };
    return { ...item, places: { ...item.places, [screen.id]: { ...place, ...(want && { want }), ...(was && { was }) } } };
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

function land<T extends Placement>(
  items: readonly T[],
  id: string,
  { screen, cell, swapped }: Omit<Landing, 'bounds'>,
  mode: WidgetShift['mode'],
  screens: readonly Screen[],
): T[] {
  const spots = layoutOf(items, screens);
  const from = spots.get(id)?.cell;
  const cells = new Map([[id, cell]]);
  if (swapped && from) cells.set(swapped, from);
  // Упёрся в соседа и остался каким был: выбранный размер не меняется.
  const resized = mode !== 'move' && from && (from.cols !== cell.cols || from.rows !== cell.rows) ? id : undefined;
  return write(toCells(items, screens), screen, cells, spots, { resized }).map((item) =>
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
    return place ? land(items, id, place, mode, screens) : [...items];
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
  return land(items, id, { ...moved, screen: spot.screen }, by.mode, screens);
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
  const found = placeOn(item.places, target);
  const known = found && isCells(found) ? recall(found, grid) : undefined;
  const cell =
    known && isSameGrid(known.grid, grid)
      ? nearestFree({ col: known.col, row: known.row, cols: known.cols, rows: known.rows }, taken, grid)
      : firstFree(sizeOf(item), taken, grid);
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
    const resize = ({ col, row, grid }: Recorded): Recorded => ({ col, row, ...spans[size], grid });
    const places = Object.fromEntries(
      Object.entries(one.places).map(([key, place]) => [
        key,
        isCells(place) ? { ...resize(place), label: place.label, ...(place.was && { was: resize(place.was) }) } : place,
      ]),
    );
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
    const here = items.filter((item) => spots.get(item.id)?.screen.id === screen.id && !isPage(item));
    if (extra?.home === screen.id) here.push(extra);
    if (here.length === 0) continue;
    const entries = (sizeFor: (item: T) => DesktopWidgetSize): Entry[] =>
      here.map((item) => ({ id: item.id, size: sizeFor(item), cell: spots.get(item.id)?.cell ?? last }));
    // Сначала выбранные размеры. Не помещаются: те, что видны сейчас, выбор при этом не забыт.
    const cells = arrange(entries(sizeOf), grid) ?? arrange(entries((item) => spots.get(item.id)?.size ?? sizeOf(item)), grid);
    if (!cells) return null;
    next = write(next, screen, cells, spots, { tidy: true });
  }
  return next;
}
