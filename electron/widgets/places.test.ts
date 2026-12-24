// @vitest-environment node
import { expect, it } from 'vitest';
import { boundsOf, gap, gridOf, hasOverlaps, isTidy, spans } from './grid.ts';
import { dragged, homeScreen, landing, layoutOf, moveToScreen, nudge, put, tidied, toCells, withNew, withSize, type Placement, type Screen } from './places.ts';

const area = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
const main: Screen = { id: '1', label: 'Ноутбук', primary: true, workArea: area(0, 0, 1920, 1040) };
const side: Screen = { id: '2', label: 'DELL', primary: false, workArea: area(1920, -200, 2560, 1400) };
const both = [main, side];
const [grid, sideGrid] = [gridOf(main.workArea), gridOf(side.workArea)];

const blank = (id: string, size: Placement['size'] = 'M', widget = 'today-plan'): Placement => ({ id, widget, size, home: '1', places: {} });
const spotOf = (items: Placement[], id: string, screens = both) => layoutOf(items, screens).get(id);
const cells = (items: Placement[], screens = both) => [...layoutOf(items, screens).values()].flatMap(({ cell }) => cell ?? []);
/** Виджеты, поставленные по порядку: как их добавляет владелец. */
const added = (...items: Placement[]) =>
  items.reduce<Placement[]>((all, item) => withNew(all, item, item.home === '2' ? side : main, both) ?? all, []);
const pixels = (item: Placement, x: number, y: number, width: number, height: number, label = 'Ноутбук'): Placement => ({
  ...item,
  places: { [item.home]: { x, y, width, height, label } },
});

it('новые виджеты встают в клетки от правого края и не ложатся друг на друга', () => {
  const items = added(blank('a'), blank('b'), blank('c', 'S'));
  expect(spotOf(items, 'a')?.cell).toEqual({ col: grid.cols - 3, row: 0, ...spans.M });
  expect(spotOf(items, 'b')?.cell).toEqual({ col: grid.cols - 3, row: 3, ...spans.M });
  expect(hasOverlaps(cells(items))).toBe(false);
  let full = items;
  let count = 0;
  for (let next = withNew(full, blank(`n${count}`, 'S'), main, both); next; next = withNew(full, blank(`n${++count}`, 'S'), main, both)) full = next;
  expect(count).toBeGreaterThan(10);
  expect(hasOverlaps(cells(full))).toBe(false);
});

it('отпустили: виджет встаёт в ближайшие клетки, тень показывает то же место', () => {
  const items = added(blank('a'), blank('b'));
  const start = spotOf(items, 'a');
  if (!start?.bounds) throw new Error('Нет места');
  const moved = dragged(blank('a'), start, start.bounds, { mode: 'move', dx: -523.4, dy: 208.7 });
  const shadow = landing(items, 'a', moved, 'move', both);
  const next = put(items, 'a', moved, 'move', both);
  expect(spotOf(next, 'a')?.bounds).toEqual(shadow?.bounds);
  expect(spotOf(next, 'a')?.cell).toMatchObject({ col: grid.cols - 3 - 4, row: 2 });
  expect(spotOf(next, 'b')).toEqual(spotOf(items, 'b'));

  // На другой монитор: он становится своим.
  const there = put(items, 'a', { ...start.bounds, x: 3000, y: 100 }, 'move', both);
  expect(there[0]?.home).toBe('2');
  expect(spotOf(there, 'a')?.screen.id).toBe('2');
  expect(spotOf(there, 'a')?.cell).toMatchObject(spans.M);
});

it('размер мышью и стрелками идёт по клеткам и упирается в соседа', () => {
  const items = put(added(blank('a'), blank('b', 'S')), 'a', area(0, 0, 400, 300), 'move', both);
  const wide = nudge(items, 'a', { mode: 'resize', dx: 1, dy: 0, cells: true }, both);
  expect(spotOf(wide, 'a')?.cell).toMatchObject({ col: 0, cols: 4, rows: 3 });
  expect(spotOf(nudge(wide, 'a', { mode: 'move', dx: 0, dy: 1, cells: true }, both), 'a')?.cell).toMatchObject({ col: 0, row: 1, cols: 4 });
  const spot = spotOf(items, 'a');
  if (!spot?.bounds) throw new Error('Нет места');
  const pulled = dragged(blank('a'), spot, spot.bounds, { mode: 'resize', dx: 260, dy: -900 });
  expect(pulled.height).toBe(boundsOf(grid, { col: 0, row: 0, ...spans.M }).height);
  expect(spotOf(put(items, 'a', pulled, 'resize', both), 'a')?.cell).toMatchObject({ cols: 5, rows: 3 });
});

it('монитор отключили: виджет на видимом без наложений, вернули: на прежнем месте', () => {
  const items = added(blank('a'), blank('b'), { ...blank('c', 'L'), home: '2' }, { ...blank('d', 'L'), home: '2' });
  const before = layoutOf(items, both);
  const alone = layoutOf(items, [main]);
  expect([...alone.values()].every(({ screen, bounds }) => screen.id === '1' && bounds)).toBe(true);
  expect(hasOverlaps(cells(items, [main]))).toBe(false);
  expect(alone.get('a')).toEqual(before.get('a'));
  expect(layoutOf(items, both)).toEqual(before);

  // Подвинули, пока монитора нет: место запомнилось для этого экрана, домом остался прежний.
  const moved = put(items, 'c', area(0, 0, 400, 400), 'move', [main]);
  expect(spotOf(moved, 'c', [main])?.cell).toMatchObject({ col: 0, row: 0 });
  expect(spotOf(moved, 'c')).toEqual(before.get('c'));
});

it('монитор вернулся с другим номером: узнаётся по названию, но не среди одинаковых', () => {
  const [item] = added({ ...blank('a'), home: '2' });
  if (!item) throw new Error('Нет виджета');
  const renamed = { ...side, id: '7' };
  expect(homeScreen(item, [main, renamed])?.id).toBe('7');
  expect(spotOf([item], 'a', [main, renamed])?.cell).toEqual({ col: sideGrid.cols - 3, row: 0, ...spans.M });
  expect(homeScreen(item, [main, renamed, { ...side, id: '8' }])).toBeUndefined();
});

it('другое разрешение и обратно: порядок прежний, наложений нет, места не забыты', () => {
  const items = added(blank('a', 'L'), blank('b', 'L'), blank('c', 'S'), blank('d'));
  const before = layoutOf(items, both);
  for (const [width, height] of [[1366, 720], [1097, 569], [2560, 1392], [3840, 2112], [780, 391]] as const) {
    const other = { ...main, workArea: area(0, 0, width, height) };
    const now = cells(items, [other]);
    expect(hasOverlaps(now)).toBe(false);
    // На 780×391 всего 24 клетки: лишний не показан, но место за ним остаётся.
    if (width > 1000) expect(now).toHaveLength(4);
  }
  expect(layoutOf(items, both)).toEqual(before);
  expect(layoutOf(items, [])).toEqual(new Map());
});

it('другой размер и другой монитор; не хватает места: отказ, ничего не меняется', () => {
  const items = added(blank('a'), blank('b'));
  const large = withSize(items, 'a', 'L', both);
  expect(large && spotOf(large, 'a')?.cell).toMatchObject(spans.L);
  expect(large && hasOverlaps(cells(large))).toBe(false);
  const there = moveToScreen(items, 'a', '2', both);
  expect(there && spotOf(there, 'a')).toMatchObject({ screen: { id: '2' }, cell: { col: sideGrid.cols - 3, row: 0 } });
  const back = there && moveToScreen(there, 'a', '1', both);
  expect(back && spotOf(back, 'a')).toEqual(spotOf(items, 'a'));
  expect(moveToScreen(items, 'a', 'нет', both)).toEqual(items);

  let full = items;
  for (let next = withNew(full, blank(`${full.length}`, 'S'), main, both); next; next = withNew(full, blank(`${full.length}`, 'S'), main, both)) full = next;
  expect(withSize(full, 'a', 'XL', both)).toBeNull();
  expect(withNew(full, blank('x', 'L'), main, both)).toBeNull();
});

it('«Разложить ровно»: без дыр на каждом мониторе, новый виджет помещается вместе со всеми', () => {
  const scattered = put(put(added(blank('a', 'L'), blank('b', 'S'), blank('c'), { ...blank('d', 'S'), home: '2' }), 'a', area(300, 300, 0, 0), 'move', both), 'c', area(900, 600, 0, 0), 'move', both);
  const next = tidied(scattered, both);
  if (!next) throw new Error('Не поместилось');
  const spots = layoutOf(next, both);
  const entries = (screen: string) => next.flatMap(({ id, size }) => {
    const spot = spots.get(id);
    return spot?.cell && spot.screen.id === screen ? [{ id, size, cell: spot.cell }] : [];
  });
  expect(isTidy(entries('1'), grid)).toBe(true);
  expect(isTidy(entries('2'), sideGrid)).toBe(true);
  expect(tidied(next, both)).toEqual(next);
  const more = tidied(next, both, blank('e', 'XL'));
  expect(more && cells(more)).toHaveLength(5);
  expect(tidied(Array.from({ length: 30 }, (_, index) => blank(`${index}`, 'S')), [main])).toBeNull();
});

it('прежний файл с наложением: все в клетках, порядок похожий, повторный перевод ничего не двигает', () => {
  const old = [
    pixels(blank('запуск', 'S', 'launcher-quick'), 1420, 30, 320, 200),
    pixels(blank('дата', 'M', 'today-date'), 1500, 140, 400, 300),
    pixels(blank('расписание', 'L', 'campus-schedule'), 700, 20, 460, 470),
    pixels(blank('кампус', 'L', 'campus-next'), 180, 45, 470, 460),
    pixels(blank('проекты', 'L', 'projects-stats'), 190, 560, 460, 460),
    pixels(blank('заметки', 'M', 'notes-recent'), 720, 590, 400, 300),
    pixels(blank('топ-3', 'M', 'today-top3'), 1210, 610, 400, 300),
  ];
  const now = toCells(old, [main]);
  expect(cells(now, [main])).toHaveLength(7);
  expect(hasOverlaps(cells(now, [main]))).toBe(false);
  expect(toCells(now, [main])).toEqual(now);
  // Никто не уехал дальше, чем на свой размер.
  for (const { id, places } of old) {
    const [was, is] = [places['1'], spotOf(now, id, [main])?.bounds];
    if (!was || !('x' in was) || !is) throw new Error(id);
    expect(Math.hypot(was.x - is.x, was.y - is.y), id).toBeLessThan(460);
  }
  const tidy = tidied(now, [main]);
  if (!tidy) throw new Error('Не поместилось');
  const boxes = [...layoutOf(tidy, [main]).values()].flatMap(({ bounds }) => bounds ?? []);
  expect(Math.max(...boxes.map(({ x, width }) => x + width))).toBeGreaterThan(1920 - 2 * gap);
});

it('тесный экран: крупные показаны размером меньше, никто не пропадает', () => {
  const old = (['S', 'L', 'L', 'L', 'L', 'M', 'M'] as const).map((size, index) => pixels(blank(`${index}`, size), index * 150, (index % 3) * 250, 460, 460));
  for (const [width, height] of [[1536, 816], [1280, 672], [1097, 569]] as const) {
    const laptop = { ...main, workArea: area(0, 0, width, height) };
    const now = toCells(old, [laptop]);
    expect(now).toHaveLength(7);
    if (width > 1100) expect(cells(now, [laptop])).toHaveLength(7);
    expect(hasOverlaps(cells(now, [laptop]))).toBe(false);
  }
  // Просторно: размеры прежние.
  const roomy = [{ ...main, workArea: area(0, 0, 2560, 1392) }];
  expect([...layoutOf(old, roomy).values()].map(({ size }) => size)).toEqual(old.map(({ size }) => size));
  // Уменьшился только показ: выбранный размер вернётся вместе с местом.
  const laptop = [{ ...main, workArea: area(0, 0, 1280, 672) }];
  expect([...layoutOf(old, laptop).values()].filter(({ size }) => size !== 'L').length).toBeGreaterThan(3);
  expect(toCells(old, laptop).map(({ size }) => size)).toEqual(old.map(({ size }) => size));
});

it('«Сегодня» занимает рабочую область, край отодвигается, новое разрешение занимает снова целиком', () => {
  const [page] = withNew([], blank('p', 'XL', 'today'), main, both) ?? [];
  if (!page) throw new Error('Нет страницы');
  const at = (items: Placement[], screens = both) => spotOf(items, 'p', screens)?.bounds;
  expect(at([page])).toEqual(main.workArea);
  const large = { ...main, workArea: area(0, 0, 3840, 2112) };
  expect(at([page], [large])).toEqual(large.workArea);

  const pull = (items: Placement[], by: Parameters<typeof dragged>[3]) => {
    const spot = spotOf(items, 'p');
    if (!spot?.bounds) throw new Error('Нет места');
    return dragged(page, spot, spot.bounds, by);
  };
  const pulled = pull([page], { mode: 'left', dx: 200, dy: 50 });
  expect(pulled).toEqual(area(200, 0, 1720, 1040));
  const moved = put([page], 'p', pulled, 'left', both);
  expect(at(moved)).toEqual(pulled);
  // За край монитора не выходит и от другого края не отъезжает.
  expect(pull(moved, { mode: 'left', dx: -900, dy: 0 })).toEqual(main.workArea);
  expect(pull(moved, { mode: 'resize', dx: 900, dy: 900 })).toEqual(pulled);
  expect(pull(moved, { mode: 'left', dx: 5000, dy: 0 })).toEqual(area(1530, 0, 390, 1040));
  expect(pull(moved, { mode: 'resize', dx: -5000, dy: -5000 })).toEqual(area(200, 0, 390, 320));

  // На другом мониторе снова целиком, а своё место не забыто.
  const there = moveToScreen(moved, 'p', '2', both) ?? [];
  expect(at(there)).toEqual(side.workArea);
  expect(at(moved, [side])).toEqual(side.workArea);
  expect(at(moveToScreen(there, 'p', '1', both) ?? [])).toEqual(pulled);
  expect(withSize(moved, 'p', 'S', both)).toEqual(moved);

  // В сетке не участвует: виджеты её не замечают.
  const mixed = withNew(moved, blank('a'), main, both) ?? [];
  expect(spotOf(mixed, 'a')?.cell).toEqual({ col: grid.cols - 3, row: 0, ...spans.M });
  expect(at(tidied(mixed, both) ?? [])).toEqual(pulled);
});

it('имя встроенного свойства вместо монитора: виджет на основном, ничего не ломается', () => {
  for (const home of ['constructor', '__proto__', 'toString']) {
    const item = { ...blank('a'), home };
    expect(homeScreen(item, both)).toBeUndefined();
    expect(spotOf([item], 'a')?.screen.id).toBe('1');
    expect(spotOf(moveToScreen([item], 'a', '2', both) ?? [], 'a')?.bounds?.x).toBeGreaterThanOrEqual(1920);
  }
});
