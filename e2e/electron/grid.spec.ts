import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ElectronApplication, Page } from '@playwright/test';
import { toIsoDate } from '../../src/lib/date.ts';
import { campusWeek } from '../../src/test/externalFixture.ts';
import { seedExternalEvents } from '../helpers.ts';
import { expect, launch, test } from './helpers.ts';
import { dayScene, nightScene, samplePicture } from './samplePicture.ts';
import { addWidget, colorsIn, currentBounds, findWidget, openSettings, placed, setSecondScreen, type Bounds } from './widgetWindows.ts';

test.describe.configure({ timeout: 240_000 });

/** Набор владельца со снимка 24.12: места в пикселях, дата налезает на «Запуск». */
const ownerSet = [
  ['launcher-quick', 'S', 1420, 30, 320, 200],
  ['today-date', 'M', 1500, 140, 400, 300],
  ['campus-schedule', 'L', 700, 20, 460, 470],
  ['campus-next', 'L', 180, 45, 470, 460],
  ['projects-stats', 'L', 190, 560, 460, 460],
  ['notes-recent', 'M', 720, 590, 400, 300],
  ['today-top3', 'M', 1210, 610, 400, 300],
] as const;

const oldFile = (userData: string) => {
  const items = ownerSet.map(([widget, size, x, y, width, height], index) => ({
    id: `${String(index + 1).repeat(8)}-1111-4111-8111-${String(index + 1).repeat(12)}`,
    widget,
    size,
    opacity: 82,
    home: 'прежний',
    places: { прежний: { x, y, width, height, label: '' } },
  }));
  const text = JSON.stringify({ items });
  writeFileSync(join(userData, 'widgets.json'), text);
  return text;
};

/** Монитор 1920×1080 с панелью задач вместо настоящего. */
const setScreen = (app: ElectronApplication, width = 1920, height = 1080) =>
  app.evaluate(
    ({ screen }, size) => {
      const [first] = screen.getAllDisplays();
      if (!first) throw new Error('Нет монитора');
      const bounds = { x: 0, y: 0, ...size };
      const one = { ...first, bounds, workArea: { ...bounds, height: size.height - 48 } };
      screen.getAllDisplays = () => [one];
      screen.getPrimaryDisplay = () => one;
      screen.getDisplayMatching = () => one;
      screen.emit('display-metrics-changed');
    },
    { width, height },
  );

const boxes = (app: ElectronApplication): Promise<Record<string, Bounds>> =>
  app.evaluate(({ BrowserWindow }) =>
    Object.fromEntries(
      BrowserWindow.getAllWindows().flatMap((window) => {
        const id = /\/widget\/([a-z0-9-]+)\?/.exec(window.webContents.getURL())?.[1];
        return id && id !== 'panel' && id !== 'shadow' ? [[id, window.getBounds()]] : [];
      }),
    ),
  );

/** Наложения и все промежутки между соседями. При масштабе Windows 125% окно округляется на пиксель. */
function measure(all: Record<string, Bounds>) {
  const list = Object.values(all);
  const gaps: number[] = [];
  let overlaps = 0;
  for (const a of list) {
    for (const b of list) {
      if (a === b) continue;
      const [across, down] = [a.x < b.x + b.width && b.x < a.x + a.width, a.y < b.y + b.height && b.y < a.y + a.height];
      if (across && down) overlaps++;
      if (down && b.x >= a.x + a.width) gaps.push(b.x - a.x - a.width);
      if (across && b.y >= a.y + a.height) gaps.push(b.y - a.y - a.height);
    }
  }
  return { overlaps, smallest: Math.min(...gaps) };
}
const isEven = async (app: ElectronApplication) => {
  const { overlaps, smallest } = measure(await boxes(app));
  return overlaps === 0 && Math.abs(smallest - 14) <= 1;
};

const mainPage = (app: ElectronApplication) => {
  const view = app.windows().find((page) => !page.url().includes('/widget/'));
  if (!view) throw new Error('Нет главного окна');
  return view;
};

test('прежний файл переходит в сетку и остаётся рядом; «Разложить ровно» и «Вернуть как было»', async ({ userData }) => {
  const before = oldFile(userData);
  const app = await launch(userData);
  await app.firstWindow();
  await expect.poll(() => app.windows().length).toBe(8);
  await setScreen(app);
  await expect.poll(() => isEven(app)).toBe(true);
  expect(readFileSync(join(userData, 'widgets.before-grid.json'), 'utf8')).toBe(before);
  const saved = JSON.parse(readFileSync(join(userData, 'widgets.json'), 'utf8')) as { version: number };
  expect(saved.version).toBe(2);

  const view = mainPage(app);
  await openSettings(view);
  // Растащим: первая правка записывает места для этого монитора.
  await placed(view, 'Топ-3').getByRole('button', { name: /^Переместить/ }).focus();
  await view.keyboard.press('ArrowLeft');
  await view.waitForTimeout(300);
  const messy = await boxes(app);
  await view.getByRole('button', { name: 'Разложить ровно' }).click();
  await expect(view.getByRole('button', { name: 'Вернуть как было' })).toBeVisible();
  await expect.poll(async () => measure(await boxes(app)).overlaps).toBe(0);
  const tidy = await boxes(app);
  expect(tidy).not.toEqual(messy);

  // Нажали ещё раз: никто не двинулся, а вернуть по-прежнему можно.
  await view.getByRole('button', { name: 'Разложить ровно' }).click();
  await view.waitForTimeout(400);
  expect(await boxes(app)).toEqual(tidy);
  // Стрелка вверх у верхнего виджета ничего не двигает, и вернуть по-прежнему можно.
  const [top] = Object.entries(tidy).sort(([, a], [, b]) => a.y - b.y)[0] ?? [];
  await view.evaluate(async (widget) => {
    const api = window.orbita?.desktop.widgets;
    const found = (await api?.get())?.widgets.find((one) => one.widget === widget);
    if (!found) throw new Error('Нет виджета');
    await api?.shift(found.id, { mode: 'move', dx: 0, dy: -1, cells: true });
  }, top);
  expect(await boxes(app)).toEqual(tidy);
  await view.getByRole('button', { name: 'Вернуть как было' }).click();
  await expect.poll(() => boxes(app)).toEqual(messy);
  await expect(view.getByRole('button', { name: 'Вернуть как было' })).toHaveCount(0);
  await app.close();
  // Второй запуск прежний файл не трогает.
  const again = await launch(userData);
  await again.firstWindow();
  await expect.poll(() => again.windows().length).toBe(8);
  expect(readFileSync(join(userData, 'widgets.before-grid.json'), 'utf8')).toBe(before);
  await again.close();
});

test('правка на тесном масштабе не уменьшает виджеты: вернулся масштаб, вернулась раскладка', async ({ app, view }) => {
  await setScreen(app);
  await openSettings(view);
  // Набор владельца, дата маленькая: так он весь помещается в свои размеры.
  const set = ownerSet.map(([widget, size]) => [widget, widget === 'today-date' ? 'S' : size] as const);
  await view.evaluate(async (all) => {
    for (const [widget, size] of all) await window.orbita?.desktop.widgets.add(widget, size, true);
    await window.orbita?.desktop.widgets.arrange();
  }, set);
  const widgets = () => view.evaluate(async () => (await window.orbita?.desktop.widgets.get())?.widgets ?? []);
  const sizes = async () => (await widgets()).map(({ size }) => size);
  const chosen = set.map(([, size]) => size);
  expect(await sizes()).toEqual(chosen);
  await expect.poll(async () => Object.keys(await boxes(app)).length).toBe(7);
  await expect.poll(() => isEven(app)).toBe(true);
  const roomy = await boxes(app);

  // 175% на том же мониторе: виджеты меньше. Один сдвиг стрелкой.
  await setScreen(app, 1097, 617);
  await expect.poll(async () => Math.max(...Object.values(await boxes(app)).map(({ x, width }) => x + width))).toBeLessThanOrEqual(1098);
  expect(await sizes()).not.toEqual(chosen);
  const squeezed = JSON.stringify(await boxes(app));
  const shift = async () => {
    for (const { id } of await widgets()) {
      for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
        await view.evaluate(([one, x, y]) => window.orbita?.desktop.widgets.shift(one, { mode: 'move', dx: x, dy: y, cells: true }), [id, dx, dy] as const);
        if (JSON.stringify(await boxes(app)) !== squeezed) return true;
      }
    }
    return false;
  };
  expect(await shift()).toBe(true);

  await setScreen(app);
  await expect.poll(() => boxes(app)).toEqual(roomy);
  expect(await sizes()).toEqual(chosen);
});

test('нет места: понятное сообщение и раскладка заново вместе с новым виджетом', async ({ app, view }) => {
  await setScreen(app, 1366, 768);
  await openSettings(view);
  for (const [title, id] of [
    ['Кампус', 'campus-next'],
    ['Топ-3', 'today-top3'],
  ] as const) await addWidget(app, view, title, id);
  // Середина занята, вокруг пусто, но целиком большой виджет никуда не встаёт.
  await view.evaluate(async () => {
    const api = window.orbita?.desktop.widgets;
    for (const { id } of (await api?.get())?.widgets ?? []) {
      for (let step = 0; step < 3; step++) await api?.shift(id, { mode: 'move', dx: -1, dy: 0, cells: true });
      await api?.shift(id, { mode: 'move', dx: 0, dy: 1, cells: true });
    }
  });
  const answer = await view.evaluate(async () => {
    const api = window.orbita?.desktop.widgets;
    const first = await api?.add('campus-schedule', 'XL', false);
    return { first, count: (await api?.get())?.widgets.length };
  });
  expect(answer).toMatchObject({ first: { ok: false, reason: 'no-room' }, count: 2 });
  const added = await view.evaluate(() => window.orbita?.desktop.widgets.add('campus-schedule', 'XL', true));
  expect(added).toEqual({ ok: true });
  await expect.poll(async () => Object.keys(await boxes(app)).length).toBe(3);
  await expect.poll(async () => measure(await boxes(app)).overlaps).toBe(0);
});

const panelOf = (app: ElectronApplication) => app.windows().filter((page) => page.url().includes('/widget/panel?'));

test('панель «Готово»: на каждом нужном мониторе, исчезает при любом конце правки, прав мало', async ({ app, view }) => {
  await openSettings(view);
  const widget = await addWidget(app, view, 'Топ-3', 'today-top3');
  const editing = widget.getByRole('group', { name: 'Правка: Топ-3' });
  const edit = async (): Promise<Page> => {
    await view.getByRole('button', { name: 'Править на рабочем столе' }).click();
    await expect(editing).toBeVisible();
    await expect.poll(() => panelOf(app).length).toBe(1);
    const [panel] = panelOf(app);
    if (!panel) throw new Error('Нет панели');
    await expect(panel.getByRole('toolbar', { name: 'Правка виджетов' })).toBeVisible();
    return panel;
  };
  const ended = async () => {
    await expect(editing).toHaveCount(0);
    await expect.poll(() => panelOf(app).length).toBe(0);
    await expect.poll(() => app.windows().filter((page) => page.url().includes('/widget/shadow?')).length).toBe(0);
  };

  let panel = await edit();
  for (const name of ['Готово', 'Разложить ровно', 'Вернуть как было']) await expect(panel.getByRole('button', { name, exact: true })).toBeVisible();
  // Снизу по центру рабочей области.
  const area = await app.evaluate(({ screen, BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows().find((one) => one.webContents.getURL().includes('/widget/panel?'));
    if (!window) throw new Error('Нет панели');
    return screen.getDisplayMatching(window.getBounds()).workArea;
  });
  const at = await currentBounds(app, 'panel');
  expect(Math.abs(at.x + at.width / 2 - area.x - area.width / 2)).toBeLessThanOrEqual(2);
  expect(area.y + area.height - at.y - at.height).toBeGreaterThanOrEqual(12);

  // Двигается, но за рабочую область не выходит.
  await panel.evaluate(() => window.orbita?.desktop.widgetWindow.drag({ mode: 'move', dx: 9_000, dy: 9_000 }, true));
  const corner = await currentBounds(app, 'panel');
  expect(corner.x + corner.width).toBeLessThanOrEqual(area.x + area.width + 1);
  expect(corner.y + corner.height).toBeLessThanOrEqual(area.y + area.height + 1);

  const refused = await panel.evaluate(async () => {
    const bridge = window.orbita;
    if (!bridge) throw new Error('Нет моста');
    const { desktop } = bridge;
    const all: Record<string, () => Promise<unknown>> = {
      ключ: () => bridge.secrets.get('github'),
      кампус: () => bridge.campus.get('/ru'),
      сеть: () => bridge.http.request('1', { url: 'https://example.com/', method: 'GET', timeoutMs: 1000 }),
      виджеты: () => desktop.widgets.get(),
      добавить: () => desktop.widgets.add('today-plan', 'S', false),
      'разложить из настроек': () => desktop.widgets.arrange(),
      вид: () => desktop.widgets.setLook({ opacity: 70 }),
      убрать: () => desktop.widgetWindow.remove(),
      размер: () => desktop.widgetWindow.resize('L'),
      фокус: () => desktop.widgetWindow.focus(),
      печатать: () => desktop.widgetWindow.type({ widget: 'today-inbox', size: 'M', x: 0, y: 0, width: 300, height: 300 }),
      растянуть: () => desktop.widgetWindow.drag({ mode: 'resize', dx: 50, dy: 0 }, true),
    };
    const passed: string[] = [];
    for (const [name, run] of Object.entries(all)) await run().then(() => passed.push(name), () => undefined);
    return passed;
  });
  expect(refused).toEqual([]);
  // А виджет не распоряжается остальными.
  const arranged = await widget.evaluate(() => window.orbita?.desktop.widgetWindow.arrange().then(() => 'прошло', () => 'отклонено'));
  expect(arranged).toBe('отклонено');

  await panel.getByRole('button', { name: 'Готово' }).click();
  await ended();
  panel = await edit();
  // Панель закрывается раньше, чем отпустят клавишу.
  await panel.keyboard.press('Escape').catch(() => undefined);
  await ended();
  await edit();
  await widget.keyboard.press('Escape');
  await ended();
  await edit();
  await view.getByRole('button', { name: 'Готово' }).click();
  await ended();

  // Второй монитор: панель появляется вместе с виджетом и уходит вместе с монитором.
  await setSecondScreen(app, true);
  await addWidget(app, view, 'Привычки', 'goals-habits');
  await edit();
  await placed(view, 'Привычки').getByRole('radiogroup', { name: 'Монитор: Привычки' }).getByText('Тестовый').click();
  await expect.poll(() => panelOf(app).length).toBe(2);
  await setSecondScreen(app, false);
  await expect.poll(() => panelOf(app).length).toBe(1);

  // Убрали последний виджет.
  await placed(view, 'Привычки').getByRole('button', { name: 'Убрать «Привычки»' }).click();
  await placed(view, 'Топ-3').getByRole('button', { name: 'Убрать «Топ-3»' }).click();
  await expect.poll(() => app.windows().length).toBe(1);
});

test('выход из приложения во время правки: панель ему не мешает', async ({ userData }) => {
  const app = await launch(userData);
  const view = await app.firstWindow();
  await openSettings(view);
  await addWidget(app, view, 'Топ-3', 'today-top3');
  await view.getByRole('button', { name: 'Править на рабочем столе' }).click();
  await expect.poll(() => panelOf(app).length).toBe(1);
  await app.close();
  expect(existsSync(join(userData, 'widgets.json'))).toBe(true);
});

test('фон и тема меняются в приложении и сразу видны на виджетах; свой фон важнее', async ({ userData }) => {
  const wallpaper = join(userData, 'wallpaper');
  writeFileSync(wallpaper, samplePicture(960, 540, nightScene));
  const app = await launch(userData, [], { ORBITA_WALLPAPER: wallpaper });
  const view = await app.firstWindow();
  await openSettings(view);
  const top3 = await addWidget(app, view, 'Топ-3', 'today-top3');
  const habits = await addWidget(app, view, 'Привычки', 'goals-habits');
  await view.evaluate(() => window.orbita?.desktop.widgets.add('today', 'XL', false));
  const today = await findWidget(app, 'today');
  const look = (page: Page) => page.locator('main').getAttribute('data-look');
  const backing = (page: Page) => page.locator('main').evaluate((main) => parseInt(main.style.getPropertyValue('--backing')));
  const everywhere = async (mode: string) => {
    for (const page of [top3, habits, today]) await expect.poll(() => look(page)).toBe(mode);
  };
  await everywhere('solid');
  expect(await backing(top3)).toBe(100);

  const inApp = view.getByRole('radiogroup', { name: 'Фон окна' });
  await inApp.getByText('Прозрачный').click();
  await everywhere('clear');
  // Тёмные обои: карточки заметно прозрачнее, чем у «Стекла».
  await expect.poll(() => backing(habits)).toBeLessThan(65);
  await inApp.getByText('Стекло').click();
  await everywhere('glass');

  const bg = (page: Page) => page.evaluate(() => document.documentElement.style.getPropertyValue('--bg'));
  await view.getByText('Фиолетовая', { exact: true }).click();
  const violet = await bg(view);
  for (const page of [top3, today]) await expect.poll(() => bg(page)).toBe(violet);

  await placed(view, 'Топ-3').getByRole('button', { name: 'Фон «Топ-3». Сменить' }).click();
  await view.getByRole('menuitemcheckbox', { name: 'Обычный' }).click();
  await expect.poll(() => look(top3)).toBe('solid');
  await view.getByRole('radiogroup', { name: 'Фон всех виджетов' }).getByText('Прозрачный').click();
  await expect.poll(() => look(habits)).toBe('clear');
  expect(await look(top3)).toBe('solid');
  await placed(view, 'Топ-3').getByRole('button', { name: 'Фон «Топ-3». Сменить' }).click();
  await view.getByRole('menuitemcheckbox', { name: 'Как у всех' }).click();
  await expect.poll(() => look(top3)).toBe('clear');
  await app.close();
});

test('«Прозрачный» просвечивает по-настоящему: копии обоев нет ни на виджете, ни на странице, а под виджетом она пустая', async ({ userData }) => {
  const wallpaper = join(userData, 'wallpaper');
  // Чистый зелёный: попади копия обоев в окно, её было бы видно сразу.
  writeFileSync(wallpaper, samplePicture(960, 540, () => [0, 90, 0]));
  const app = await launch(userData, [], { ORBITA_WALLPAPER: wallpaper });
  const view = await app.firstWindow();
  await openSettings(view);
  const top3 = await addWidget(app, view, 'Топ-3', 'today-top3');
  await view.evaluate(() => window.orbita?.desktop.widgets.add('today', 'XL', false));
  const today = await findWidget(app, 'today');
  await view.getByRole('radiogroup', { name: 'Фон всех виджетов' }).getByText('Прозрачный').click();
  const backing = (page: Page) => page.locator('main').evaluate((main) => parseInt(main.style.getPropertyValue('--backing')) / 100);
  for (const page of [top3, today]) await expect(page.locator('main')).toHaveAttribute('data-look', 'clear');
  await expect.poll(() => backing(top3)).toBeLessThan(0.5);
  await top3.waitForTimeout(1_000);

  /** Пустое поле карточки: подложка, поверх неё заливка на 58-72%. */
  const expectCard = async (page: Page, left: number, top: number) => {
    const share = await backing(page);
    const [low, high] = [0.55, 0.75].map((fill) => 1 - (1 - share) * (1 - fill)) as [number, number];
    const colors = await colorsIn(page, { x: left + 60, y: top + 5, width: 30, height: 3 });
    for (const [, green, , alpha] of colors) {
      expect(alpha / 255).toBeGreaterThan(low);
      expect(alpha / 255).toBeLessThan(high);
      expect(green).toBeLessThan(90);
    }
  };
  await expectCard(top3, 0, 0);
  expect((await colorsIn(top3, { x: 0, y: 0, width: 2, height: 2 })).every(([, , , alpha]) => alpha === 0)).toBe(true);
  const card = await today.locator('main [data-widget]').first().boundingBox();
  if (!card) throw new Error('Нет карточек');
  await expectCard(today, card.x, card.y);
  // Между карточками пусто, остаётся только слабое свечение яркой карточки.
  expect(Math.max(...(await colorsIn(today, { x: 0, y: 0, width: 200, height: 4 })).map(([, , , alpha]) => alpha))).toBeLessThan(10);

  /** Сколько непрозрачных точек на странице под виджетом. Углы карточки скруглены, поэтому без краёв. */
  const under = async (dx = 0) => {
    const [page, widget] = [await currentBounds(app, 'today'), await currentBounds(app, 'today-top3')];
    const area = { x: widget.x - page.x + dx + 8, y: widget.y - page.y + 8, width: widget.width - 16, height: widget.height - 16 };
    return (await colorsIn(today, area)).filter(([, , , alpha]) => alpha > 0).length;
  };
  await expect.poll(() => under()).toBe(0);
  const { width } = await currentBounds(app, 'today-top3');
  expect(await under(-width)).toBeGreaterThan(0);
  // Виджет тащат: пустое место едет за ним, а прежнее снова видно.
  await view.getByRole('button', { name: 'Править на рабочем столе' }).click();
  await top3.evaluate(() => window.orbita?.desktop.widgetWindow.drag({ mode: 'move', dx: -300, dy: 0 }, false));
  await expect.poll(() => today.locator('mask rect').nth(1).getAttribute('x')).toBe(String((await currentBounds(app, 'today-top3')).x - (await currentBounds(app, 'today')).x));
  await top3.evaluate(() => window.orbita?.desktop.widgetWindow.drag({ mode: 'move', dx: 0, dy: 0 }, true));
  await view.getByRole('button', { name: 'Готово' }).click();

  // Плотность можно поднять, а опустить ниже нужной для чтения нельзя.
  const slider = view.getByRole('slider', { name: 'Плотность подложки' });
  await slider.fill('80');
  for (const page of [top3, today]) await expect.poll(() => backing(page)).toBe(0.8);
  await slider.fill('20');
  await expect.poll(() => backing(top3)).toBeLessThan(0.5);
  await placed(view, 'Топ-3').getByRole('button', { name: 'Убрать «Топ-3»' }).click();
  await expect(today.locator('mask')).toHaveCount(0);
  await app.close();
});

/** Что не помещается в карточку при настоящих размерах сетки. */
const spills = (page: Page) =>
  page.evaluate(() => {
    const card = document.querySelector('main > section');
    const box = card?.getBoundingClientRect();
    if (!card || !box) return ['нет карточки'];
    return [...card.querySelectorAll<HTMLElement>('*')].flatMap((one) => {
      const { right, bottom, width } = one.getBoundingClientRect();
      const clipped = one.closest('[class*=scroll], [class*=list], [class*=grid], ul, ol') !== null;
      return width > 0 && !clipped && (right > box.right + 1 || bottom > box.bottom + 1) ? [one.className || one.tagName] : [];
    });
  });

for (const [name, scene] of Object.entries({ ночь: nightScene, день: dayScene })) {
  test(`снимки набора владельца до и после раскладки: ${name}`, async ({ userData }) => {
    oldFile(userData);
    const wallpaper = join(userData, 'wallpaper');
    const picture = samplePicture(1920, 1080, scene);
    writeFileSync(wallpaper, picture);
    const app = await launch(userData, [], { ORBITA_WALLPAPER: wallpaper });
    await app.firstWindow();
    await setScreen(app);
    await expect.poll(() => app.windows().length).toBe(8);
    const view = mainPage(app);
    // Раньше первого показа базы ещё нет: тест создал бы свою, пустую, и ждал бы бесконечно.
    await expect(view.locator('main h1')).toBeVisible();
    await seedExternalEvents(view, campusWeek(toIsoDate(new Date())));
    await openSettings(view);

    /** Весь стол: обои и снимки окон на своих местах. */
    const shoot = async (title: string) => {
      await view.waitForTimeout(1_200);
      const all = await boxes(app);
      const parts: string[] = [];
      for (const [id, { x, y, width, height }] of Object.entries(all)) {
        const page = await findWidget(app, id);
        expect(await spills(page), `${title}: ${id}`).toEqual([]);
        const image = (await page.screenshot({ omitBackground: true })).toString('base64');
        parts.push(`<img src="data:image/png;base64,${image}" style="position:absolute;left:${x}px;top:${y}px;width:${width}px;height:${height}px">`);
      }
      const canvas = await app.evaluate(async ({ BrowserWindow }, html) => {
        const window = new BrowserWindow({ show: false, width: 1440, height: 810, useContentSize: true, webPreferences: { offscreen: true } });
        await window.loadURL('about:blank');
        await window.webContents.executeJavaScript(`document.body.style.cssText='margin:0;overflow:hidden;zoom:.75';document.body.innerHTML=${JSON.stringify(html)};Promise.all([...document.images].map((one)=>one.decode()))`);
        await new Promise((done) => setTimeout(done, 700));
        const image = (await window.webContents.capturePage()).toPNG().toString('base64');
        window.destroy();
        return image;
      }, `<div style="position:relative;width:1920px;height:1080px;overflow:hidden;background:url(data:image/png;base64,${picture.toString('base64')}) 0 0/1920px 1080px">${parts.join('')}</div>`);
      writeFileSync(`test-results/preview/grid-${name}-${title}.png`, Buffer.from(canvas, 'base64'));
    };

    await view.getByRole('radiogroup', { name: 'Фон всех виджетов' }).getByText('Стекло').click();
    await shoot('1-перевод');
    await view.getByRole('button', { name: 'Разложить ровно' }).click();
    await expect(view.getByRole('button', { name: 'Вернуть как было' })).toBeVisible();
    await shoot('2-ровно');
    await view.getByRole('radiogroup', { name: 'Фон всех виджетов' }).getByText('Прозрачный').click();
    await shoot('3-прозрачный');
    await view.getByRole('radiogroup', { name: 'Фон всех виджетов' }).getByText('Обычный').click();
    await shoot('4-обычный');
    await view.getByRole('button', { name: 'Править на рабочем столе' }).click();
    await expect.poll(() => panelOf(app).length).toBe(1);
    const [panel] = panelOf(app);
    if (!panel) throw new Error('Нет панели');
    await expect(panel.getByRole('button', { name: 'Готово' })).toBeVisible();
    await panel.screenshot({ path: `test-results/preview/grid-${name}-панель.png` });
    const small = await findWidget(app, 'launcher-quick');
    await small.waitForTimeout(500);
    await small.screenshot({ path: `test-results/preview/grid-${name}-правка-S.png` });
    await app.close();
  });
}
