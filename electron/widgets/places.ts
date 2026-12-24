import type { Rectangle } from 'electron';
import { todayPage, type DesktopWidgetSize, type WidgetShift } from '../../src/platform/types.ts';

/** Место от угла рабочей области монитора, без панели задач. */
export interface Place extends Rectangle {
  /** Название монитора: после переподключения Windows может дать ему другой номер. */
  label: string;
}

export interface Screen {
  id: string;
  label: string;
  primary: boolean;
  workArea: Rectangle;
}

export interface Placement {
  widget: string;
  size: DesktopWidgetSize;
  /** Монитор, который выбрал владелец. Не меняется, пока он отключён. */
  home: string;
  /** Своё место на каждом мониторе, где виджет хоть раз поставили. */
  places: Record<string, Place>;
}

type Range = readonly [min: number, initial: number, max: number];
interface Limits {
  width: Range;
  height: Range;
}

/** Пределы размера окна в пикселях экрана. */
export const sizeLimits: Record<DesktopWidgetSize, Limits> = {
  S: { width: [240, 320, 440], height: [180, 200, 320] },
  M: { width: [340, 400, 620], height: [260, 300, 520] },
  L: { width: [400, 460, 820], height: [400, 460, 800] },
  XL: { width: [700, 860, 1300], height: [400, 440, 900] },
};

/** Больше любого монитора: при показе обрезается по рабочей области, поэтому новое разрешение страница тоже займёт целиком. */
const whole = 20_000;
/** Страница «Сегодня»: от узкой колонки до всего монитора. */
export const pageLimits: Limits = { width: [390, whole, whole], height: [320, whole, whole] };

export const isPage = ({ widget }: Pick<Placement, 'widget'>): boolean => widget === todayPage;
const limitsOf = (item: Placement) => (isPage(item) ? pageLimits : sizeLimits[item.size]);

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));
const within = ([min, , max]: Range, value: number) => clamp(Math.round(value), min, max);

/** `home` приходит из файла: «constructor» нашёлся бы у любого объекта. */
const placeOn = (places: Placement['places'], id: string): Place | undefined => (Object.hasOwn(places, id) ? places[id] : undefined);

/** Монитор владельца: тот же номер, а если номер сменился, единственный монитор с тем же названием. */
export function homeScreen({ home, places }: Placement, screens: readonly Screen[]): Screen | undefined {
  const label = placeOn(places, home)?.label;
  const namesakes = label ? screens.filter((screen) => screen.label === label) : [];
  return screens.find(({ id }) => id === home) ?? (namesakes.length === 1 ? namesakes[0] : undefined);
}

function fit(place: Rectangle, { workArea }: Screen): Rectangle {
  const width = Math.min(place.width, workArea.width);
  const height = Math.min(place.height, workArea.height);
  return {
    x: workArea.x + clamp(place.x, 0, workArea.width - width),
    y: workArea.y + clamp(place.y, 0, workArea.height - height),
    width,
    height,
  };
}

/**
 * Где виджет сейчас. Сохранённое место здесь не меняется: вернётся монитор или прежнее разрешение,
 * вернётся и место.
 */
export function resolve(item: Placement, screens: readonly Screen[]): { screen: Screen; bounds: Rectangle } | null {
  const home = homeScreen(item, screens);
  const screen = home ?? screens.find(({ primary }) => primary) ?? screens[0];
  if (!screen) return null;
  const { width, height } = limitsOf(item);
  const place =
    placeOn(item.places, screen.id) ??
    // На чужом мониторе страница занимает его целиком, а не место, подобранное под свой.
    (isPage(item) ? undefined : placeOn(item.places, item.home)) ?? { x: 0, y: 0, width: width[1], height: height[1] };
  return { screen, bounds: fit(place, screen) };
}

const overlap = (a: Rectangle, b: Rectangle) =>
  Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));

/** Запоминает место там, где виджет отпустили. Пока свой монитор отключён, он остаётся своим. */
export function put<T extends Placement>(item: T, bounds: Rectangle, screens: readonly Screen[]): T {
  const now = resolve(item, screens);
  if (!now) return item;
  const screen = screens.reduce((best, next) => (overlap(next.workArea, bounds) > overlap(best.workArea, bounds) ? next : best), now.screen);
  return putOn(item, screen, bounds, homeScreen(item, screens) !== undefined);
}

function putOn<T extends Placement>(item: T, screen: Screen, bounds: Rectangle, asHome: boolean): T {
  const placed = fit({ ...bounds, x: bounds.x - screen.workArea.x, y: bounds.y - screen.workArea.y }, screen);
  const place = { ...placed, x: placed.x - screen.workArea.x, y: placed.y - screen.workArea.y, label: screen.label };
  return { ...item, home: asHome ? screen.id : item.home, places: { ...item.places, [screen.id]: place } };
}

/** Владелец сам выбрал другой монитор. */
export function moveToScreen<T extends Placement>(item: T, id: string, screens: readonly Screen[]): T {
  const target = screens.find((screen) => screen.id === id);
  const now = resolve(item, screens);
  if (!target || !now) return item;
  if (placeOn(item.places, id)) return { ...item, home: id };
  if (isPage(item)) return onWholeScreen(item, target);
  const { workArea } = now.screen;
  const bounds = { ...now.bounds, x: now.bounds.x - workArea.x + target.workArea.x, y: now.bounds.y - workArea.y + target.workArea.y };
  return putOn(item, target, bounds, true);
}

/** Страница на всю рабочую область. */
export const onWholeScreen = <T extends Placement>(item: T, { id, label }: Screen): T => ({
  ...item,
  home: id,
  places: { ...item.places, [id]: { x: 0, y: 0, width: whole, height: whole, label } },
});

/** Размер из списка действует на всех мониторах, угол остаётся на месте. */
export function withSize<T extends Placement>(item: T, size: DesktopWidgetSize): T {
  if (size === item.size || isPage(item)) return item;
  const [width, height] = [sizeLimits[size].width[1], sizeLimits[size].height[1]];
  const places = Object.fromEntries(Object.entries(item.places).map(([id, place]) => [id, { ...place, width, height }]));
  return { ...item, size, places };
}

/** Место после сдвига от `bounds`. Страницу за край монитора не вытянуть: иначе она отъехала бы от другого края. */
export function shifted(item: Placement, bounds: Rectangle, { mode, dx, dy }: WidgetShift, screens: readonly Screen[]): Rectangle {
  if (mode === 'move') return { ...bounds, x: Math.round(bounds.x + dx), y: Math.round(bounds.y + dy) };
  const { width, height } = limitsOf(item);
  const area = isPage(item) ? resolve(item, screens)?.screen.workArea : undefined;
  const right = bounds.x + bounds.width;
  if (mode === 'left') {
    const next = Math.min(within(width, bounds.width - dx), area ? right - area.x : Infinity);
    return { ...bounds, x: right - next, width: next };
  }
  return {
    ...bounds,
    width: Math.min(within(width, bounds.width + dx), area ? area.x + area.width - bounds.x : Infinity),
    height: Math.min(within(height, bounds.height + dy), area ? area.y + area.height - bounds.y : Infinity),
  };
}

const margin = 24;
const gap = 14;
const step = 20;

/** Свободное место для нового виджета: сверху вниз от правого края, слева обычно лежат значки. */
export function freeSpot(size: DesktopWidgetSize, { workArea }: Screen, taken: readonly Rectangle[]): Rectangle {
  const width = Math.min(sizeLimits[size].width[1], workArea.width);
  const height = Math.min(sizeLimits[size].height[1], workArea.height);
  const corner = { x: Math.max(workArea.x, workArea.x + workArea.width - width - margin), y: workArea.y + margin, width, height };
  for (let { x } = corner; x >= workArea.x; x -= step) {
    for (let { y } = corner; y + height <= workArea.y + workArea.height; y += step) {
      const around = { x: x - gap, y: y - gap, width: width + 2 * gap, height: height + 2 * gap };
      if (taken.every((other) => overlap(around, other) === 0)) return { x, y, width, height };
    }
  }
  return corner;
}
