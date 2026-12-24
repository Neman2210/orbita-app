// @vitest-environment node
import { expect, it } from 'vitest';
import { freeSpot, homeScreen, moveToScreen, onWholeScreen, put, resolve, shifted, sizeLimits, withSize, type Placement, type Screen } from './places.ts';

const area = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
const main: Screen = { id: '1', label: 'Ноутбук', primary: true, workArea: area(0, 0, 1920, 1040) };
const side: Screen = { id: '2', label: 'DELL', primary: false, workArea: area(1920, -200, 2560, 1400) };
const both = [main, side];
const blank: Placement = { widget: 'today-plan', size: 'M', home: '1', places: {} };
const boundsOf = (item: Placement, screens: Screen[]) => resolve(item, screens)?.bounds;

it('виджет стоит там, где его отпустили, и на том мониторе, где его больше', () => {
  const item = put(blank, area(3000, 100, 400, 300), both);
  expect(item.home).toBe('2');
  expect(boundsOf(item, both)).toEqual(area(3000, 100, 400, 300));
  expect(put(blank, area(1700, 100, 400, 300), both).home).toBe('1');
});

it('монитор отключили: виджет на видимом, вернули: на прежнем месте', () => {
  const item = put(blank, area(3900, 900, 400, 300), both);
  expect(boundsOf(item, [main])).toEqual(area(1520, 740, 400, 300));
  expect(homeScreen(item, [main])).toBeUndefined();

  // Подвинули, пока монитора нет: место запомнилось для этого экрана, домом остался прежний.
  const moved = put(item, area(100, 100, 400, 300), [main]);
  expect(boundsOf(moved, [main])).toEqual(area(100, 100, 400, 300));
  expect(boundsOf(moved, both)).toEqual(area(3900, 900, 400, 300));
  expect(boundsOf(item, both)).toEqual(area(3900, 900, 400, 300));
});

it('монитор вернулся с другим номером: узнаётся по названию, но не среди одинаковых', () => {
  const item = put(blank, area(3000, 100, 400, 300), both);
  const renamed = { ...side, id: '7' };
  expect(homeScreen(item, [main, renamed])?.id).toBe('7');
  expect(boundsOf(item, [main, renamed])).toEqual(area(3000, 100, 400, 300));
  expect(homeScreen(item, [main, renamed, { ...side, id: '8' }])).toBeUndefined();
});

it('меньшее разрешение и выход за край: виджет целиком на экране, с прежним разрешением место прежнее', () => {
  const item = put(blank, area(1500, 700, 400, 300), both);
  const small = { ...main, workArea: area(0, 0, 1280, 680) };
  expect(boundsOf(item, [small])).toEqual(area(880, 380, 400, 300));
  expect(boundsOf(item, both)).toEqual(area(1500, 700, 400, 300));
  expect(boundsOf(put(blank, area(-900, -900, 400, 300), both), both)).toEqual(area(0, 0, 400, 300));
  const tiny = { ...main, workArea: area(0, 0, 300, 200) };
  expect(boundsOf(item, [tiny])).toEqual(area(0, 0, 300, 200));
  expect(resolve(item, [])).toBeNull();
});

it('размер меняется в пределах разрешённого', () => {
  const { width, height } = sizeLimits.M;
  const from = area(10, 20, 400, 300);
  expect(shifted(blank, from, { mode: 'resize', dx: 5000, dy: -5000 }, both)).toEqual(area(10, 20, width[2], height[0]));
  expect(shifted(blank, from, { mode: 'move', dx: 1.4, dy: -7.6 }, both)).toEqual(area(11, 12, 400, 300));
  const large = withSize(put(blank, from, both), 'L');
  expect(boundsOf(large, both)).toEqual(area(10, 20, 460, 460));
  expect(withSize(large, 'L')).toBe(large);
});

it('перенос на другой монитор из настроек: первое место такое же, потом своё', () => {
  const item = moveToScreen(put(blank, area(100, 50, 400, 300), both), '2', both);
  expect(boundsOf(item, both)).toEqual(area(2020, -150, 400, 300));
  const back = moveToScreen(item, '1', both);
  expect(boundsOf(back, both)).toEqual(area(100, 50, 400, 300));
  expect(moveToScreen(back, 'нет', both)).toBe(back);
});

it('новые виджеты не ложатся друг на друга, а полный экран не мешает добавить ещё', () => {
  const taken: ReturnType<typeof area>[] = [];
  for (let count = 0; count < 8; count++) taken.push(freeSpot('M', main, taken));
  taken.forEach((a, index) =>
    taken.slice(index + 1).forEach((b) => {
      expect(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y).toBe(true);
    }),
  );
  expect(taken[0]).toEqual(area(1496, 24, 400, 300));
  expect(freeSpot('XL', main, [main.workArea])).toEqual(area(1036, 24, 860, 440));
});

it('«Сегодня» занимает рабочую область, край отодвигается, новое разрешение занимает снова целиком', () => {
  const page = onWholeScreen<Placement>({ widget: 'today', size: 'XL', home: '', places: {} }, main);
  expect(boundsOf(page, both)).toEqual(main.workArea);
  const large = { ...main, workArea: area(0, 0, 3840, 2112) };
  expect(boundsOf(page, [large])).toEqual(large.workArea);

  const pulled = shifted(page, main.workArea, { mode: 'left', dx: 200, dy: 50 }, both);
  expect(pulled).toEqual(area(200, 0, 1720, 1040));
  const moved = put(page, pulled, both);
  expect(boundsOf(moved, both)).toEqual(pulled);
  // За край монитора не выходит и от другого края не отъезжает.
  expect(shifted(moved, pulled, { mode: 'left', dx: -900, dy: 0 }, both)).toEqual(main.workArea);
  expect(shifted(moved, pulled, { mode: 'resize', dx: 900, dy: 900 }, both)).toEqual(pulled);
  expect(shifted(moved, pulled, { mode: 'left', dx: 5000, dy: 0 }, both)).toEqual(area(1530, 0, 390, 1040));
  expect(shifted(moved, pulled, { mode: 'resize', dx: -5000, dy: -5000 }, both)).toEqual(area(200, 0, 390, 320));

  // На другом мониторе снова целиком, а своё место не забыто.
  expect(boundsOf(moveToScreen(moved, '2', both), both)).toEqual(side.workArea);
  expect(boundsOf(moved, [side])).toEqual(side.workArea);
  expect(boundsOf(moveToScreen(moveToScreen(moved, '2', both), '1', both), both)).toEqual(pulled);
  expect(withSize(moved, 'S')).toBe(moved);
});

it('имя встроенного свойства вместо монитора: виджет на основном, ничего не ломается', () => {
  for (const home of ['constructor', '__proto__', 'toString']) {
    const item: Placement = { widget: 'today-plan', size: 'M', home, places: {} };
    expect(homeScreen(item, both)).toBeUndefined();
    expect(boundsOf(item, both)).toEqual(area(0, 0, sizeLimits.M.width[1], sizeLimits.M.height[1]));
    expect(boundsOf(moveToScreen(item, '2', both), both)?.x).toBeGreaterThanOrEqual(1920);
  }
});
