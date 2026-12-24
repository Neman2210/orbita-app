import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import cases from '../../../ios/App/Rules/Tests/RulesTests/widgets.json';

/**
 * Раскладка сборного виджета живёт в Swift: ios/App/Rules/Sources/Rules/Widgets/BoardLayout.swift. Здесь её пересказ
 * на TypeScript. Он проверяет сам способ деления места, а общие примеры (`board` в widgets.json) сверяют обе версии:
 * те же числа ждёт `swift test`. Меняешь правила: поправь обе и примеры, `npx vitest run src/platform/ios/boardLayout.test.ts`.
 */
const swift = readFileSync('ios/App/Rules/Sources/Rules/Widgets/BoardLayout.swift', 'utf8');
const size = (name: string) => {
  const found = new RegExp(`static let ${name}(?:: Double)? = ([\\d.]+)`).exec(swift);
  if (!found) throw new Error(`В BoardLayout.swift нет BoardSize.${name}`);
  return Number(found[1]);
};
const Size = {
  title: size('title'), note: size('note'), caption: size('caption'), button: size('button'), label: size('label'),
  captionGap: size('captionGap'), rowGap: size('rowGap'), tile: size('tile'), tallTile: size('tallTile'),
  gap: size('gap'), wideGap: size('wideGap'), longestNote: size('longestNote'),
};

interface Group {
  part: 'main' | 'done' | 'nextDay';
  hasLabel?: boolean;
  notes: number[];
}
interface Shape {
  header: number;
  hasPhrase?: boolean;
  isTiles?: boolean;
  isRoomy?: boolean;
  groups: Group[];
}
interface Place {
  isOpen: boolean;
  isRoomy: boolean;
  rows: number[][];
}

const count = (place: Place) => place.rows.reduce((sum, rows) => sum + rows.length, 0);

function grown(shape: Shape, place: Place, allowsSpare: boolean): Place | null {
  const index = shape.groups.findIndex((group, at) => (place.rows[at]?.length ?? 0) < group.notes.length);
  const group = shape.groups[index];
  if (!place.isOpen || !group || (!allowsSpare && group.part !== 'main')) return null;
  const lines = place.isRoomy ? Math.min(1, group.notes[place.rows[index]?.length ?? 0] ?? 0) : 0;
  return { ...place, rows: place.rows.map((rows, at) => (at === index ? [...rows, lines] : rows)) };
}

const widened = (shape: Shape, place: Place): Place | null =>
  place.isOpen && !place.isRoomy
    ? { ...place, isRoomy: true, rows: place.rows.map((rows, at) => rows.map((_, row) => Math.min(1, shape.groups[at]?.notes[row] ?? 0))) }
    : null;

function heightOf(shape: Shape, place: Place): number {
  if (shape.isTiles) return Size.tile;
  if (!place.isOpen) return shape.header;
  const items = shape.hasPhrase ? [Size.title] : [];
  shape.groups.forEach((group, index) => {
    const rows = place.rows[index] ?? [];
    if (rows.length > 0 && group.hasLabel) items.push(Size.label);
    items.push(...rows.map((lines) => Size.title + Size.note * lines));
  });
  return shape.header + Size.captionGap + items.reduce((sum, item) => sum + item, 0) + Size.rowGap * Math.max(0, items.length - 1);
}

const hiddenOf = (shape: Shape, place: Place) =>
  shape.groups.reduce((sum, group, index) => {
    const seen = place.rows[index]?.length ?? 0;
    return group.part === 'done' || (group.part === 'nextDay' && seen === 0) ? sum : sum + group.notes.length - seen;
  }, 0);

function layout(shapes: readonly Shape[], available: number) {
  const blank = (shape: Shape, isOpen: boolean): Place => ({ isOpen, isRoomy: shape.isRoomy === true, rows: shape.groups.map(() => []) });
  let places = shapes.map((shape) => blank(shape, shape.isTiles === true));
  const gaps = Math.max(0, shapes.length - 1);
  const total = (list: readonly Place[]) => shapes.reduce((sum, shape, index) => sum + heightOf(shape, list[index] as Place), Size.gap * gaps);
  const fits = (place: Place, index: number) => {
    const next = places.with(index, place);
    if (total(next) > available) return false;
    places = next;
    return true;
  };

  shapes.forEach((shape, index) => {
    if (places[index]?.isOpen) return;
    const open = blank(shape, true);
    fits(shape.hasPhrase ? open : (grown(shape, open, true) ?? open), index);
  });

  for (const allowsSpare of [false, true]) {
    if (allowsSpare) {
      shapes.forEach((shape, index) => {
        const next = widened(shape, places[index] as Place);
        if (next) fits(next, index);
      });
    }
    const full = new Set<number>();
    for (;;) {
      const found = shapes.flatMap((shape, index) => {
        const place = places[index] as Place;
        const next = full.has(index) ? null : grown(shape, place, allowsSpare);
        return next ? [{ index, next, seen: count(place) }] : [];
      });
      const [chosen] = found.sort((a, b) => a.seen - b.seen || a.index - b.index);
      if (!chosen) break;
      if (!fits(chosen.next, chosen.index)) full.add(chosen.index);
    }
  }

  for (let lines = 2; lines <= Size.longestNote; lines++) {
    shapes.forEach((shape, index) =>
      shape.groups.forEach((group, at) =>
        (places[index]?.rows[at] ?? []).forEach((now, row) => {
          if (!places[index]?.isRoomy || now !== lines - 1 || (group.notes[row] ?? 0) < lines) return;
          const place = places[index];
          fits({ ...place, rows: place.rows.map((rows, g) => (g === at ? rows.with(row, lines) : rows)) }, index);
        }),
      ),
    );
  }

  let rest = Math.max(0, available - total(places));
  const extra = gaps > 0 ? Math.min(Size.wideGap - Size.gap, rest / gaps) : 0;
  rest -= extra * gaps;
  const taller = shapes.some(({ isTiles }) => isTiles) ? Math.min(Size.tallTile - Size.tile, rest) : 0;
  return {
    places,
    gap: Size.gap + extra,
    tile: Size.tile + taller,
    height: total(places) + extra * gaps + taller,
    hidden: shapes.map((shape, index) => hiddenOf(shape, places[index] as Place)),
  };
}

/** Большой на 338×354 и 321×324, вся страница iPhone 16 по оценке 338×550, заметно ниже и выше неё. Поля по 12. */
const heights = { large: [300, 330], page: [430, 526, 640, 720] };

const list = (total: number, notes = 1): number[] => Array.from({ length: total }, () => notes);
const main = (total: number, notes = 1): Group[] => (total > 0 ? [{ part: 'main', notes: list(total, notes) }] : []);
const block = (groups: Group[], header = Size.caption): Shape => ({ header, groups, hasPhrase: !groups.some(({ part }) => part === 'main') });
const launch: Shape = { header: Size.caption, isTiles: true, groups: [] };
const next: Shape = { ...block(main(1)), isRoomy: true };

/** Сколько всего у каждого блока: ничего, обычный день, очень много. */
const loads: Record<string, Shape[]> = {
  пусто: [block([]), block([]), block([]), block([]), block([]), block([], Size.button), launch],
  обычно: [
    block([{ part: 'main', notes: [1, 1, 0, 0] }, { part: 'done', notes: [0, 1] }]),
    block(main(3)),
    block([...main(2), { part: 'nextDay', hasLabel: true, notes: list(3) }, { part: 'nextDay', hasLabel: true, notes: list(2) }]),
    next,
    block(main(3)),
    block([{ part: 'main', notes: [2, 1, 0, 3] }], Size.button),
    launch,
  ],
  'очень много': [
    block([...main(40), { part: 'done', notes: list(20) }]),
    block(main(3)),
    block([...main(12), { part: 'nextDay', hasLabel: true, notes: list(12) }]),
    next,
    block(main(40)),
    block(main(6, 3), Size.button),
    launch,
  ],
};

/** Все наборы блоков без повторов, порядок тоже любой: берутся прямой и обратный. */
function sets(limit: number): number[][] {
  const all = Array.from({ length: 2 ** 7 }, (_, bits) => [0, 1, 2, 3, 4, 5, 6].filter((index) => bits & (1 << index)));
  const right = all.filter(({ length }) => length > 0 && length <= limit);
  return right.flatMap((set) => [set, set.toReversed()]);
}

it('любой набор на обоих размерах помещается, ни один блок не пропал, место не пустует', () => {
  let checked = 0;
  for (const [family, limit] of [['large', 4], ['page', 6]] as const) {
    for (const available of heights[family]) {
      for (const [load, shapes] of Object.entries(loads)) {
        for (const set of sets(limit)) {
          const chosen = set.map((index) => shapes[index] as Shape);
          const { places, height, hidden, gap } = layout(chosen, available);
          const name = `${load}, ${available}, ${set.join()}`;
          if (height > available) expect.unreachable(`${name}: ${height}`);
          // Каждый блок открыт: видна фраза, плитки или хотя бы одна строка.
          if (!places.every((place, index) => place.isOpen && (chosen[index]?.hasPhrase || chosen[index]?.isTiles || count(place) > 0))) {
            expect.unreachable(`${name}: блок пропал`);
          }
          // Есть скрытые строки: свободного места меньше, чем на ещё одну. У главных она короткая.
          const isCut = chosen.some(({ groups }, index) => groups.some(({ part, notes }, at) => part === 'main' && (places[index]?.rows[at]?.length ?? 0) < notes.length));
          const line = Size.title + Size.rowGap + (isCut ? 0 : Size.note);
          if (hidden.some((rows) => rows > 0) && available - height + (gap - Size.gap) * (set.length - 1) >= line) {
            expect.unreachable(`${name}: пустует ${available - height}`);
          }
          checked += 1;
        }
      }
    }
  }
  expect(checked).toBeGreaterThan(3_000);
});

it('заметок больше, чем в снимке: место всё равно не пустует', () => {
  const found = /const maxNotes = (\d+)/.exec(readFileSync('src/features/today/phoneWidgets/snapshot.ts', 'utf8'));
  const cap = Number(found?.[1]);
  const total = 60;
  const empty = block([]);
  for (const lines of [0, 1, 3]) {
    const notes = block(main(Math.min(cap, total), lines), Size.button);
    for (const set of [[notes], [notes, launch], [empty, empty, empty, notes]]) {
      for (const available of [330, 526]) {
        const { places, height, gap } = layout(set, available);
        const place = places[set.indexOf(notes)] as Place;
        const missing = total - count(place);
        const line = Size.title + Size.rowGap + (place.isRoomy && lines > 0 ? Size.note : 0);
        const free = available - height + (gap - Size.gap) * (set.length - 1);
        expect(missing).toBeGreaterThan(0);
        expect(free, `${lines}, ${available}, ${set.length}`).toBeLessThan(line);
      }
    }
  }
});

it('сделанное в «ещё N» не входит', () => {
  const done = block([{ part: 'done', notes: list(20) }]);
  expect(layout([done], 120).hidden).toEqual([0]);
});

it('место уходит от коротких к длинным, потом следующим дням и тексту заметок', () => {
  const empty = block([]);
  const long = block(main(20));
  const [short] = layout([empty, long, empty, empty], 330).places.slice(1);
  const crowded = layout([long, long, long, long], 330);
  expect(count(short as Place)).toBeGreaterThan(Math.max(...crowded.places.map(count)) + 2);
  expect(Math.max(...crowded.places.map(count)) - Math.min(...crowded.places.map(count))).toBeLessThanOrEqual(1);

  // Две пары на всю высоту большого: дальше следующие дни, у начатого дня честное «ещё N».
  const schedule = block([...main(2), ...[4, 4, 4].map((total): Group => ({ part: 'nextDay', hasLabel: true, notes: list(total) }))]);
  const filled = layout([schedule], 330);
  expect(filled.places[0]?.rows.map((rows) => rows.length)).toEqual([2, 4, 1, 0]);
  expect(filled.hidden).toEqual([3]);
  // Тем же дням места не дают, пока у соседа не показано главное.
  expect(layout([schedule, long], 330).places[0]?.rows.map((rows) => rows.length)).toEqual([2, 0, 0, 0]);

  expect(layout([block(main(2, 3), Size.button)], 330).places[0]?.rows).toEqual([[3, 3]]);
  expect(layout([block(main(2, 3), Size.button), long], 330).places[0]).toEqual({ isOpen: true, isRoomy: false, rows: [[0, 0]] });
});

it('совсем низкий виджет: у последних блоков остаётся шапка с «ещё N»', () => {
  const long = block(main(9));
  const { places, height, hidden } = layout(Array.from({ length: 6 }, () => long), 215);
  expect(height).toBeLessThanOrEqual(215);
  expect(places.map(({ isOpen }) => isOpen)).toEqual([true, true, true, false, false, false]);
  expect(hidden.slice(3)).toEqual([9, 9, 9]);
});

it('общие примеры: Swift делит место так же', () => {
  const found = cases.board.layouts.map(({ name, height, shapes }) => {
    const { places, gap, tile, height: used, hidden } = layout(shapes as Shape[], height);
    const round = (value: number) => Math.round(value * 100) / 100;
    return { name, rows: places.map(({ rows }) => rows), open: places.map(({ isOpen }) => isOpen), roomy: places.map(({ isRoomy }) => isRoomy), hidden, gap: round(gap), tile: round(tile), used: round(used) };
  });
  expect(found).toEqual(cases.board.layouts.map(({ name, rows, open, roomy, hidden, gap, tile, used }) => ({ name, rows, open, roomy, hidden, gap, tile, used })));
});
