import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

/**
 * Помещается ли текст в виджеты iPhone. Mac и симулятора нет, поэтому высота и ширина считаются здесь: ширина
 * букв и высота строки берутся из самих TTF расширения, кегли и отступы из `enum Fit` в Theme.swift, порядок
 * блоков повторяет виды на SwiftUI. Кернинг не учитывается (он только сужает строку). Системный шрифт отсчёта и
 * значки SF Symbols в репозитории не лежат: их размеры взяты с запасом.
 */
const widgets = 'ios/App/Widgets';

function readFont(weight: 'Regular' | 'SemiBold' | 'Bold') {
  const file = readFileSync(`${widgets}/Fonts/Commissioner-${weight}.ttf`);
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const tables = new Map<string, number>();
  for (let index = 0; index < view.getUint16(4); index++) {
    const at = 12 + index * 16;
    tables.set(file.toString('latin1', at, at + 4), view.getUint32(at + 8));
  }
  const table = (name: string) => {
    const at = tables.get(name);
    if (at === undefined) throw new Error(`В шрифте нет таблицы ${name}`);
    return at;
  };
  const unit = view.getUint16(table('head') + 18);
  const hhea = table('hhea');
  const height = (view.getInt16(hhea + 4) - view.getInt16(hhea + 6) + view.getInt16(hhea + 8)) / unit;
  const metrics = view.getUint16(hhea + 34);

  const cmap = table('cmap');
  const records = Array.from({ length: view.getUint16(cmap + 2) }, (_, index) => cmap + 4 + index * 8);
  const unicode = records.find((at) => view.getUint16(at) === 3 && view.getUint16(at + 2) === 1);
  if (unicode === undefined) throw new Error('В шрифте нет таблицы Юникода');
  const map = cmap + view.getUint32(unicode + 4);
  const size2 = view.getUint16(map + 6);
  const glyph = (code: number) => {
    for (let at = 0; at < size2; at += 2) {
      if (code > view.getUint16(map + 14 + at)) continue;
      const start = view.getUint16(map + 16 + size2 + at);
      if (code < start) return 0;
      const delta = view.getUint16(map + 16 + size2 * 2 + at);
      const place = map + 16 + size2 * 3 + at;
      const offset = view.getUint16(place);
      if (offset === 0) return (code + delta) & 0xffff;
      const found = view.getUint16(place + offset + (code - start) * 2);
      return found === 0 ? 0 : (found + delta) & 0xffff;
    }
    return 0;
  };

  return {
    /** Высота строки в долях кегля. */
    height,
    width(text: string, size: number) {
      let total = 0;
      for (const letter of text) {
        const found = glyph(letter.codePointAt(0) ?? 0);
        if (found === 0) throw new Error(`В шрифте нет знака «${letter}»`);
        total += view.getUint16(table('hmtx') + 4 * Math.min(found, metrics - 1));
      }
      return (total / unit) * size;
    },
  };
}

const regular = readFont('Regular');
const semibold = readFont('SemiBold');
const bold = readFont('Bold');
type Font = typeof regular;

const theme = readFileSync(`${widgets}/Theme.swift`, 'utf8');
const names = [
  'margin', 'gap', 'caption', 'countdown', 'headline', 'days', 'title', 'note', 'stamp',
  'compactTitle', 'compactNote', 'rowGap', 'compactRowGap', 'topGap', 'listGap', 'columnGap', 'box', 'boxGap', 'add', 'scale',
] as const;
const Fit = Object.fromEntries(
  names.map((name) => {
    const found = new RegExp(`static let ${name}: CGFloat = ([\\d.]+)`).exec(theme);
    if (!found) throw new Error(`В Theme.swift нет Fit.${name}`);
    return [name, Number(found[1])];
  }),
) as Record<(typeof names)[number], number>;

/** Текст занимает целое число точек экрана (@3x). */
const pixels = (value: number) => Math.ceil(value * 3) / 3;
const line = (size: number, font: Font = regular) => pixels(size * font.height);
/** Системный шрифт отсчёта: высота строки San Francisco около 1,19 кегля. */
const systemLine = (size: number) => pixels(size * 1.2);
const stack = (blocks: readonly number[], gap: number) =>
  Math.round((blocks.reduce((sum, block) => sum + block, 0) + gap * (blocks.length - 1)) * 10) / 10;

/** Сколько строк занимает текст при переносе по словам. Слово шире строки не помещается вовсе. */
function lines(text: string, font: Font, size: number, width: number): number {
  let count = 1;
  let current = '';
  for (const word of text.split(' ')) {
    if (font.width(word, size) > width) return Infinity;
    const next = current === '' ? word : `${current} ${word}`;
    if (font.width(next, size) <= width) current = next;
    else {
      count += 1;
      current = word;
    }
  }
  return count;
}

/** Как `FitRows`: сколько строк списка видно целиком, вместе со строкой «ещё N». */
function shown(total: number, row: number, gap: number, more: number, available: number): number {
  for (let count = total; count > 1; count--) {
    const height = count * row + (count - 1) * gap + (count < total ? gap + more : 0);
    if (height <= available) return count;
  }
  return 1;
}

const screens = [
  { name: '148', small: 148, medium: 321, mediumHeight: 148, large: 321, largeHeight: 324 },
  { name: '158 (iPhone 16)', small: 158, medium: 338, mediumHeight: 158, large: 338, largeHeight: 354 },
];
const titles = ['Введение в программирование', 'Математический анализ', 'Программирование на Python'];
const room = 'Аудитория 305';

it('модель повторяет замер проверки на прежних кеглях', () => {
  // Было: поля 16, между блоками 4, отсчёт и всё остальное Commissioner.
  const title = 2 * line(14, semibold);
  const counting = [line(12), 0, line(28), line(11), 0, title, line(11), line(10)];
  const later = [line(12), 0, 2 * line(17), 0, title, line(11), line(10)];
  const deadline = [line(12), 0, line(28), 0, title, line(11), line(10)];
  // Проверка насчитала 150, 140 и 133: здесь каждая строка ещё и округлена вверх до точки экрана.
  expect([counting, later, deadline].map((blocks) => Math.round(stack(blocks, 4)))).toEqual([152, 142, 134]);
  expect(Math.round(regular.width(`10:00 · Практика, ${room}`, 11))).toBe(168);
  expect(regular.height).toBeCloseTo(1.223, 3);
  // Среднее «Расписание»: три пары не помещались на 2 pt.
  const row = line(13) + 1 + line(11);
  expect(shown(3, row, 7, line(11), 158 - 32 - line(12) - 8)).toBe(2);
  expect(shown(3, row, 7, line(11), 158 - 32 - line(12) - line(10) - 16)).toBe(1);
});

it('маленькие виджеты помещаются по высоте, название в две строки', () => {
  const table = screens.flatMap(({ name, small }) => {
    const width = small - 2 * Fit.margin;
    return titles.map((text) => {
      const titleLines = lines(text, semibold, Fit.title, width);
      expect(titleLines, `${text}, ${name}`).toBeLessThanOrEqual(2);
      // Считается по двум строкам: другое название может занять обе.
      const rest = [2 * line(Fit.title, semibold), line(Fit.note), line(Fit.stamp)];
      const around = (big: number) => stack([line(Fit.caption, semibold), 0, big, 0, ...rest], Fit.gap);
      const whenLines = lines('пт, 8 января 2027, 10:00', bold, Fit.headline, width);
      expect(whenLines).toBeLessThanOrEqual(2);
      const row = {
        screen: name,
        title: text,
        titleLines,
        available: small - 2 * Fit.margin,
        lessonCountdown: around(systemLine(Fit.countdown)),
        lessonLater: around(2 * line(Fit.headline, bold)),
        deadlineCountdown: around(systemLine(Fit.countdown)),
        deadlineDays: around(line(Fit.days, bold)),
      };
      for (const height of [row.lessonCountdown, row.lessonLater, row.deadlineCountdown, row.deadlineDays]) {
        expect(height, `${text}, ${name}`).toBeLessThanOrEqual(row.available);
      }
      return Object.values(row).join(' | ');
    });
  });
  expect(table).toMatchInlineSnapshot(`
    [
      "148 | Введение в программирование | 2 | 124 | 112.7 | 121 | 112.7 | 108.3",
      "148 | Математический анализ | 2 | 124 | 112.7 | 121 | 112.7 | 108.3",
      "148 | Программирование на Python | 2 | 124 | 112.7 | 121 | 112.7 | 108.3",
      "158 (iPhone 16) | Введение в программирование | 2 | 134 | 112.7 | 121 | 112.7 | 108.3",
      "158 (iPhone 16) | Математический анализ | 2 | 134 | 112.7 | 121 | 112.7 | 108.3",
      "158 (iPhone 16) | Программирование на Python | 2 | 134 | 112.7 | 121 | 112.7 | 108.3",
    ]
  `);
});

it('время и аудитория помещаются: уходит вид занятия, потом «онлайн», номер остаётся', () => {
  const table = screens.flatMap(({ name, small, medium, large }) => {
    const column = (medium - 2 * Fit.margin - Fit.columnGap) / 2;
    // 9 pt это цветная полоска строки списка и зазор после неё.
    const places = [
      { place: 'маленький, пара', width: small - 2 * Fit.margin, size: Fit.note },
      { place: 'маленький, список', width: small - 2 * Fit.margin - 9, size: Fit.compactNote },
      { place: 'средний, пара', width: column, size: Fit.note },
      { place: 'средний, дальше', width: column - 9, size: Fit.compactNote },
      { place: 'большой, список', width: large - 2 * Fit.margin - 9, size: Fit.note },
    ];
    return places.flatMap(({ place, width, size }) =>
      [
        [`10:00 · Практика, ${room}`, `10:00 · ${room}`, `10:00 · ${room}`],
        [`10:00 · Практика, онлайн, ${room}`, `10:00 · онлайн, ${room}`, `10:00 · ${room}`],
      ].map((variants) => {
        // Как `FitLine`: первый вариант, который помещается.
        const text = variants.find((variant) => regular.width(variant, size) <= width) ?? variants[2] ?? '';
        expect(regular.width(text, size), `${place}, ${name}`).toBeLessThanOrEqual(width);
        expect(text).toContain('305');
        return `${name} | ${place} | ${width} | ${Math.ceil(regular.width(variants[0] ?? '', size))} | ${text}`;
      }),
    );
  });
  // Тот самый случай: с «онлайн» даже ужатая строка шире экрана 148 (124,7 из 124), и пропадал номер.
  const online = regular.width(`10:00 · онлайн, ${room}`, Fit.note) * Fit.scale;
  expect(online).toBeCloseTo(124.7, 0);
  expect(online).toBeGreaterThan(148 - 2 * Fit.margin);
  const parts = readFileSync(`${widgets}/Parts.swift`, 'utf8');
  expect(parts).toContain('Text(shortest)');
  for (const file of ['NextLessonWidget', 'ScheduleWidget', 'PlanWidget']) {
    expect(readFileSync(`${widgets}/${file}.swift`, 'utf8'), file).toMatch(/shortest(Note)?: [^\n]*spot/);
  }
  expect(table).toMatchInlineSnapshot(`
    [
      "148 | маленький, пара | 124 | 168 | 10:00 · Аудитория 305",
      "148 | маленький, пара | 124 | 210 | 10:00 · Аудитория 305",
      "148 | маленький, список | 115 | 153 | 10:00 · Аудитория 305",
      "148 | маленький, список | 115 | 191 | 10:00 · Аудитория 305",
      "148 | средний, пара | 141.5 | 168 | 10:00 · Аудитория 305",
      "148 | средний, пара | 141.5 | 210 | 10:00 · Аудитория 305",
      "148 | средний, дальше | 132.5 | 153 | 10:00 · Аудитория 305",
      "148 | средний, дальше | 132.5 | 191 | 10:00 · Аудитория 305",
      "148 | большой, список | 288 | 168 | 10:00 · Практика, Аудитория 305",
      "148 | большой, список | 288 | 210 | 10:00 · Практика, онлайн, Аудитория 305",
      "158 (iPhone 16) | маленький, пара | 134 | 168 | 10:00 · Аудитория 305",
      "158 (iPhone 16) | маленький, пара | 134 | 210 | 10:00 · Аудитория 305",
      "158 (iPhone 16) | маленький, список | 125 | 153 | 10:00 · Аудитория 305",
      "158 (iPhone 16) | маленький, список | 125 | 191 | 10:00 · Аудитория 305",
      "158 (iPhone 16) | средний, пара | 150 | 168 | 10:00 · Аудитория 305",
      "158 (iPhone 16) | средний, пара | 150 | 210 | 10:00 · Аудитория 305",
      "158 (iPhone 16) | средний, дальше | 141 | 153 | 10:00 · Аудитория 305",
      "158 (iPhone 16) | средний, дальше | 141 | 191 | 10:00 · Аудитория 305",
      "158 (iPhone 16) | большой, список | 305 | 168 | 10:00 · Практика, Аудитория 305",
      "158 (iPhone 16) | большой, список | 305 | 210 | 10:00 · Практика, онлайн, Аудитория 305",
    ]
  `);
  // «План дня» в среднем: две колонки и время с концом. Без вида занятия строка ужимается, но не обрезается.
  expect(regular.width(`10:00–11:50 · ${room}`, Fit.compactNote) * Fit.scale).toBeLessThanOrEqual((321 - 2 * Fit.margin - Fit.columnGap) / 2 - 9);
  expect(readFileSync(`${widgets}/PlanWidget.swift`, 'utf8')).toContain('shortNote: joined(row.time,');
  // Самый длинный срок в маленьком ужимается, но не обрезается.
  expect(regular.width('ср, 30 декабря, до полуночи', Fit.note) * Fit.scale).toBeLessThanOrEqual(148 - 2 * Fit.margin);
});

it('списки: три пары видны в маленьком и среднем, название в большом и среднем не обрезано', () => {
  const compact = line(Fit.compactTitle, semibold) + line(Fit.compactNote);
  const regularRow = line(Fit.title, semibold) + line(Fit.note);
  const table = screens.map(({ name, small, medium, mediumHeight, large, largeHeight }) => {
    const smallArea = small - 2 * Fit.margin - line(Fit.caption, semibold) - line(Fit.stamp) - 2 * Fit.listGap;
    const mediumArea = mediumHeight - 2 * Fit.margin - line(Fit.caption, semibold) - Fit.listGap;
    const largeArea = largeHeight - 2 * Fit.margin - line(Fit.caption, semibold) - 8;
    const list = (total: number, area: number) => shown(total, compact, Fit.compactRowGap, line(Fit.stamp), area);
    // «Дальше» в среднем: название в две строки.
    const column = (medium - 2 * Fit.margin - Fit.columnGap) / 2 - 9;
    const tall = 2 * line(Fit.compactTitle, semibold) + line(Fit.compactNote);
    for (const text of titles) {
      expect(lines(text, semibold, Fit.compactTitle, column), `${text}, ${name}`).toBeLessThanOrEqual(2);
      expect(lines(text, semibold, Fit.title, medium - 2 * Fit.margin - 9), `${text}, ${name}`).toBe(1);
      expect(lines(text, semibold, Fit.title, large - 2 * Fit.margin - 9), `${text}, ${name}`).toBe(1);
    }
    const counts = {
      screen: name,
      smallOf3: list(3, smallArea),
      smallOf5: list(5, smallArea),
      mediumOf3: list(3, mediumArea),
      mediumOf5: list(5, mediumArea),
      followingOf2: shown(2, tall, Fit.compactRowGap, line(Fit.stamp), mediumArea),
      largeOf9: shown(9, regularRow, Fit.rowGap, line(Fit.stamp), largeArea),
    };
    expect(counts.smallOf3, name).toBe(3);
    expect(counts.mediumOf3, name).toBe(3);
    expect(counts.followingOf2, name).toBe(2);
    return Object.values(counts).join(' | ');
  });
  expect(table).toMatchInlineSnapshot(`
    [
      "148 | 3 | 2 | 3 | 3 | 2 | 7",
      "158 (iPhone 16) | 3 | 2 | 3 | 3 | 2 | 9",
    ]
  `);
});

it('шапка и подписи «обновлено» помещаются в маленьком', () => {
  const stamps = [
    'обновлено 22 декабря', 'обновлено вчера, 14:05', 'нужен вход · 22 декабря', 'Алматы · нужен вход',
    'Алматы · обн. 22 декабря', 'Алматы · обн. вчера, 06:00', 'кампус не загружен',
    'нет расписания', 'нет сроков', 'нужен вход',
  ];
  const captions = ['Следующая пара', 'До конца экзамена', 'До экзамена', 'До пары', 'До срока', 'Дедлайны', 'План дня'];
  for (const { name, small } of screens) {
    const width = small - 2 * Fit.margin;
    for (const text of stamps) {
      expect(regular.width(text, Fit.stamp) * Fit.scale, `${text}, ${name}`).toBeLessThanOrEqual(width);
    }
    // Значок шапки не шире 15 pt, после него 4.
    for (const text of captions) {
      expect(semibold.width(text, Fit.caption) + 19, `${text}, ${name}`).toBeLessThanOrEqual(width);
    }
  }
  const narrow = 148 - 2 * Fit.margin;
  expect(regular.width('Алматы · обн. 22 декабря', Fit.stamp)).toBeLessThanOrEqual(narrow);
  expect(regular.width('время Алматы, обновлено 22 декабря', Fit.stamp)).toBeGreaterThan(narrow);
});

it('«Мой день»: строки не выше отведённого, время и место в короткой строке не обрезаны', () => {
  const rules = readFileSync('ios/App/Rules/Sources/Rules/Widgets/BoardLayout.swift', 'utf8');
  const size = (name: string) => Number(new RegExp(`static let ${name}: Double = ([\\d.]+)`).exec(rules)?.[1]);
  expect(line(Fit.title, semibold)).toBeLessThanOrEqual(size('title'));
  expect(line(Fit.note)).toBeLessThanOrEqual(size('note'));
  for (const name of ['caption', 'label'] as const) expect(line(Fit.caption, semibold)).toBeLessThanOrEqual(size(name));
  // Плитка: значок 20 pt, зазор 4, подпись 11 pt и поля по 4.
  expect(systemLine(20) + 4 + line(Fit.caption, semibold) + 8).toBeLessThanOrEqual(size('tile'));
  // Отсчёт 22 pt стоит справа от двух строк.
  expect(systemLine(22)).toBeLessThanOrEqual(size('title') + size('note'));

  for (const { name, large } of screens) {
    const width = large - 2 * Fit.margin;
    // Полоска 3 и зазор 6, между названием и подписью ещё 6.
    const row = width - 9;
    const shrunk = (text: string, font: Font, kegel: number) => font.width(text, kegel) * Fit.scale;
    for (const title of titles) {
      for (const brief of ['10:00 · А-101', `10:00 · ${room}`, 'идёт · онлайн', 'завтра, до 18:00', 'до 18:00']) {
        expect(shrunk(title, semibold, Fit.title) + 6 + regular.width(brief, Fit.note), `${title}, ${brief}, ${name}`).toBeLessThanOrEqual(row);
      }
      // Название сжимается последним: самая длинная подпись оставляет ему больше половины строки.
      expect(regular.width('пт, 8 января 2027, до полуночи', Fit.note), name).toBeLessThanOrEqual(row * 0.6);
      // Рядом с отсчётом: 92 pt и зазор 10.
      expect(shrunk(title, semibold, Fit.title), `${title}, ${name}`).toBeLessThanOrEqual(row - 102);
    }
    // Название места длиннее 16 знаков обрезает само правило, иначе оно вытеснило бы название пары.
    expect(regular.width(`10:00 · ${'Ш'.repeat(15)}…`, Fit.note)).toBeLessThanOrEqual(row * 0.75);

    const icon = 19;
    for (const [title, stamp] of [
      ['Расписание · пн, 28 декабря · ещё 12', 'обновлено вчера, 14:05'],
      ['Расписание · завтра · ещё 3', 'нужен вход · вчера, 14:05'],
      ['Расписание · сегодня · ещё 3', 'Алматы · обн. вчера, 06:00'],
      ['План дня · осталось 12', 'Алматы · обн. 22 декабря'],
      ['Дедлайны · ещё 24', 'нужен вход · 22 декабря'],
      ['До конца экзамена', 'обновлено 22 декабря'],
    ] as const) {
      const needed = shrunk(title, semibold, Fit.caption) + shrunk(stamp, regular, Fit.stamp) + icon + 6;
      expect(needed, `${title}, ${stamp}, ${name}`).toBeLessThanOrEqual(width);
    }
    const button = semibold.width('Написать', Fit.caption) + 20 + 4 + 14;
    expect(semibold.width('Заметки · ещё 1234', Fit.caption) + icon + 8 + button, name).toBeLessThanOrEqual(width);

    const phrases = [
      ...readFileSync('ios/App/Rules/Sources/Rules/Widgets/Board.swift', 'utf8').matchAll(/phrase = [^\n]*?"([^"\\\n]+)"/g),
      ...readFileSync('ios/App/Rules/Sources/Rules/Widgets/WidgetReader.swift', 'utf8').matchAll(/"([А-ЯЁ][^"\\\n]{8,})"/g),
    ].map(([, text = '']) => text);
    expect(phrases).toContain('Появятся, когда откроешь «Орбиту»');
    expect(phrases).toContain('Данные старые, войди в кампус');
    for (const text of [...phrases, 'Пар нет по 30 декабря', '121 заметка в «Орбите»']) {
      expect(semibold.width(text, Fit.title), `${text}, ${name}`).toBeLessThanOrEqual(width);
    }
  }
  const view = readFileSync(`${widgets}/BoardWidget.swift`, 'utf8');
  for (const name of ['title', 'note', 'caption', 'label', 'button', 'captionGap', 'rowGap']) expect(view, name).toMatch(new RegExp(`BoardSize\\.${name}\\b`));
  expect(view).toContain('.frame(width: 92,');
});

it('галочка и «+»: высота строк прежняя, названиям и подписям места хватает', () => {
  const rules = readFileSync('ios/App/Rules/Sources/Rules/Widgets/BoardLayout.swift', 'utf8');
  const size = (name: string) => Number(new RegExp(`static let ${name}: Double = ([\\d.]+)`).exec(rules)?.[1]);
  // Галочка не выше самой низкой строки списка, «+» выходит из шапки на точку сверху и снизу.
  expect(Fit.box).toBeLessThanOrEqual(line(Fit.compactTitle, semibold));
  expect(Fit.box).toBeLessThanOrEqual(size('title'));
  const parts = readFileSync(`${widgets}/MarkErrand.swift`, 'utf8');
  const [, inner, outer] = /padding\(\.vertical, (\d+)\)[\s\S]*padding\(\.vertical, -(\d+)\)/.exec(parts) ?? [];
  expect(Fit.add + 2 * Number(inner) - 2 * Number(outer)).toBeLessThanOrEqual(line(Fit.caption, semibold));
  // Нажимается не меньше чем 33 на 21 pt: поле виджета, галочка и зазор, строка и по половине зазоров.
  expect(Fit.margin + Fit.box + Fit.boxGap).toBeGreaterThanOrEqual(33);
  expect(size('title') + size('rowGap')).toBeGreaterThanOrEqual(21);

  const lead = Fit.box + Fit.boxGap;
  const plus = 6 + Fit.add;
  const fits = (text: string, font: Font, kegel: number, width: number, name: string) =>
    expect(font.width(text, kegel) * Fit.scale, `${text}, ${name}`).toBeLessThanOrEqual(width);
  for (const { name, medium, large } of screens) {
    const [wide, column] = [large - 2 * Fit.margin, (medium - 2 * Fit.margin - Fit.columnGap) / 2];
    // Рядом с галочками полоски пар стоят в такой же ширине.
    fits(`10:00–11:50 · ${room}`, regular, Fit.compactNote, column - lead, name);
    for (const title of titles) {
      // Подпись справа не сжимается, название сжимается и помещается целиком.
      fits(title, semibold, Fit.title, wide - lead - 6 - regular.width('10:00 · А-101', Fit.note), name);
      fits(title, semibold, Fit.title, wide - lead - 6 - regular.width('18:00–19:30', Fit.note), name);
      fits(title, semibold, Fit.title, wide - 20 - lead, name);
    }
    for (const [title, stamp] of [
      ['План дня · осталось 12', 'Алматы · обн. 22 декабря'],
      ['План дня · ещё 12', 'нужен вход · вчера, 14:05'],
      ['План дня · всё сделано', 'Алматы · обн. вчера, 06:00'],
    ] as const) {
      const needed = (semibold.width(title, Fit.caption) + regular.width(stamp, Fit.stamp)) * Fit.scale + 19 + 6;
      expect(needed, `${title}, ${stamp}, ${name}`).toBeLessThanOrEqual(Math.min(wide, medium - 2 * Fit.margin) - plus);
    }
  }
});

it('виды пользуются этими размерами, поля свои, отсчёт цифрами одной ширины', () => {
  const files = readdirSync(widgets).filter((file) => file.endsWith('.swift'));
  const all = files.map((file) => readFileSync(`${widgets}/${file}`, 'utf8')).join('\n');
  for (const name of names) expect(all, `Fit.${name} нигде не используется`).toMatch(new RegExp(`Fit\\.${name}\\b`));
  // Системные поля выключены у каждого виджета, свои ставит общая рамка.
  expect(all.match(/\.contentMarginsDisabled\(\)/g)).toHaveLength(all.match(/\.supportedFamilies\(/g)?.length ?? 0);
  expect(all).toContain('.padding(insets)');
  expect(all).toMatch(/Text\(timerInterval:[^\n]*\n\s*\.font\(\.system\(size: size, weight: weight\)\)\s*\n\s*\.monospacedDigit\(\)/);
});
