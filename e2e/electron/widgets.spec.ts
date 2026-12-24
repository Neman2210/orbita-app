import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ElectronApplication, Page } from '@playwright/test';
import { toIsoDate } from '../../src/lib/date.ts';
import { campusWeek } from '../../src/test/externalFixture.ts';
import { seedExternalEvents } from '../helpers.ts';
import { button, fakeSupabase, signIn, status, synced } from '../syncSite.ts';
import { expect, launch, test } from './helpers.ts';
import { dayScene, nightScene, samplePicture } from './samplePicture.ts';

// Невидимое окно рисует около кадра в секунду, поэтому каждое нажатие занимает до двух секунд.
test.describe.configure({ timeout: 240_000 });

type Bounds = { x: number; y: number; width: number; height: number };

async function openSettings(view: Page) {
  await view.getByRole('link', { name: 'Настройки' }).click();
  await expect(view.getByRole('button', { name: 'Добавить виджет' })).toBeVisible();
}

const placed = (view: Page, title: string) =>
  view.getByRole('list', { name: 'Виджеты на рабочем столе' }).getByRole('listitem', { name: title, exact: true });

async function findWidget(app: ElectronApplication, id: string): Promise<Page> {
  const find = () => app.windows().find((page) => page.url().includes(`/widget/${id}?`));
  await expect.poll(() => find() !== undefined).toBe(true);
  const page = find();
  if (!page) throw new Error(`Нет окна ${id}`);
  await expect(page.locator('main > section')).toBeVisible();
  return page;
}

async function addWidget(app: ElectronApplication, view: Page, title: string, id: string): Promise<Page> {
  await view.getByRole('button', { name: 'Добавить виджет' }).click();
  await view.getByRole('menuitem', { name: title, exact: true }).click();
  await expect(placed(view, title)).toBeVisible();
  return findWidget(app, id);
}

const boundsOf = (app: ElectronApplication, id: string): Promise<Bounds | undefined> =>
  app.evaluate(
    ({ BrowserWindow }, part) =>
      BrowserWindow.getAllWindows()
        .find((window) => window.webContents.getURL().includes(part))
        ?.getBounds(),
    `/widget/${id}?`,
  );

/** При масштабе Windows 125% место и размер округляются на пиксель. */
async function expectBounds(app: ElectronApplication, id: string, expected: Bounds) {
  const near = (actual: Bounds | undefined) =>
    actual !== undefined && (['x', 'y', 'width', 'height'] as const).every((key) => Math.abs(actual[key] - expected[key]) <= 1);
  await expect
    .poll(async () => {
      const actual = await boundsOf(app, id);
      return near(actual) ? expected : actual;
    })
    .toEqual(expected);
}

async function currentBounds(app: ElectronApplication, id: string): Promise<Bounds> {
  const bounds = await boundsOf(app, id);
  if (!bounds) throw new Error(`Нет окна ${id}`);
  return bounds;
}

/** Тянет мышью. Окно едет вместе с курсором, поэтому на странице курсор возвращается к исходной точке. */
async function drag(app: ElectronApplication, widget: Page, id: string, mode: 'move' | 'resize', dx: number, dy: number) {
  const box = await widget.locator(`[data-mode="${mode}"]`).boundingBox();
  if (!box) throw new Error('Ручка не видна');
  const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const before = await currentBounds(app, id);
  await widget.mouse.move(from.x, from.y);
  await widget.mouse.down();
  await widget.mouse.move(from.x + dx, from.y + dy);
  const after =
    mode === 'move'
      ? { ...before, x: before.x + dx, y: before.y + dy }
      : { ...before, width: before.width + dx, height: before.height + dy };
  await expectBounds(app, id, after);
  if (mode === 'move') await widget.mouse.move(from.x, from.y);
  return after;
}

/** Делает вид, что справа подключён ещё один монитор, или убирает его. */
const setSecondScreen = (app: ElectronApplication, connected: boolean): Promise<Bounds> =>
  app.evaluate(({ screen }, on) => {
    const real = screen.getAllDisplays().filter(({ id }) => id !== 777);
    const [first] = real;
    if (!first) throw new Error('Нет монитора');
    const right = Math.max(...real.map(({ bounds }) => bounds.x + bounds.width));
    const area = { x: right, y: first.bounds.y, width: 1600, height: 900 };
    const all = on ? [...real, { ...first, id: 777, label: 'Тестовый', bounds: area, workArea: area }] : real;
    screen.getAllDisplays = () => all;
    screen.emit(on ? 'display-added' : 'display-removed');
    return area;
  }, connected);

test('добавить, перенести, растянуть, сменить вид, убрать; после перезапуска всё на месте', async ({ userData }) => {
  const app = await launch(userData);
  const view = await app.firstWindow();
  await openSettings(view);
  const widget = await addWidget(app, view, 'Топ-3', 'today-top3');
  await addWidget(app, view, 'Привычки', 'goals-habits');

  // Отдельное служебное окно: без рамки, без кнопки на панели задач, нажатие его не активирует.
  const kind = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .filter((window) => window.webContents.getURL().includes('/widget/'))
      .map((window) => {
        const [outer, inner] = [window.getBounds(), window.getContentBounds()];
        return {
          frame: outer.width - inner.width + outer.height - inner.height,
          focusable: window.isFocusable(),
          onTop: window.isAlwaysOnTop(),
          own: [window.isResizable(), window.isMinimizable(), window.isMaximizable()],
          parent: window.getParentWindow() !== null,
        };
      }),
  );
  expect(kind).toEqual(Array(2).fill({ frame: 0, focusable: false, onTop: false, own: [false, false, false], parent: false }));

  // Соседи не лежат друг на друге.
  const [a, b] = [await currentBounds(app, 'today-top3'), await currentBounds(app, 'goals-habits')];
  expect(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y).toBe(true);

  // Вне правки виджет сам себя не двигает.
  await expect(widget.getByRole('group', { name: 'Правка: Топ-3' })).toHaveCount(0);
  const refused = await widget.evaluate(() =>
    window.orbita?.desktop.widgetWindow.drag({ mode: 'move', dx: 50, dy: 50 }, true).then(() => 'прошло', () => 'отклонено'),
  );
  expect(refused).toBe('отклонено');

  await view.getByRole('button', { name: 'Править на рабочем столе' }).click();
  await expect(widget.getByRole('group', { name: 'Правка: Топ-3' })).toBeVisible();

  const moved = await drag(app, widget, 'today-top3', 'move', -160, 120);
  await widget.mouse.up();
  await expectBounds(app, 'today-top3', moved);

  // Escape во время переноса возвращает на место и правку не заканчивает.
  await drag(app, widget, 'today-top3', 'move', -40, 30);
  await widget.keyboard.press('Escape');
  await expectBounds(app, 'today-top3', moved);
  await widget.mouse.up();
  await expect(widget.getByRole('group', { name: 'Правка: Топ-3' })).toBeVisible();

  const larger = await drag(app, widget, 'today-top3', 'resize', 60, 40);
  await widget.mouse.up();
  await expectBounds(app, 'today-top3', larger);

  // То же стрелками: на самом виджете и из настроек.
  await widget.getByRole('button', { name: /^Переместить «Топ-3»/ }).focus();
  await widget.keyboard.press('ArrowDown');
  await expectBounds(app, 'today-top3', { ...larger, y: larger.y + 20 });
  await placed(view, 'Топ-3').getByRole('button', { name: /^Растянуть/ }).focus();
  await view.keyboard.press('ArrowLeft');
  const final = { ...larger, y: larger.y + 20, width: larger.width - 20 };
  await expectBounds(app, 'today-top3', final);

  await placed(view, 'Топ-3').getByRole('slider').fill('95');
  await expect.poll(() => widget.locator('main').evaluate((main) => main.style.getPropertyValue('--backing'))).toBe('95%');

  await view.getByRole('button', { name: 'Готово' }).click();
  await expect(widget.getByRole('group', { name: 'Правка: Топ-3' })).toHaveCount(0);
  await app.close();

  const second = await launch(userData);
  const again = await findWidget(second, 'today-top3');
  await expectBounds(second, 'today-top3', final);
  expect(await again.locator('main').evaluate((main) => main.style.getPropertyValue('--backing'))).toBe('95%');

  // Сменить размер и содержимое, убрать.
  const settings = second.windows().find((page) => !page.url().includes('/widget/'));
  if (!settings) throw new Error('Нет главного окна');
  await openSettings(settings);
  await placed(settings, 'Топ-3').getByRole('radiogroup', { name: 'Размер: Топ-3' }).getByText('Большой').click();
  await expect(again.locator('main')).toHaveAttribute('data-size', 'L');
  await expectBounds(second, 'today-top3', { ...final, width: 460, height: 460 });
  await placed(settings, 'Топ-3').getByRole('button', { name: 'Содержимое: Топ-3. Сменить' }).click();
  await settings.getByRole('menuitemcheckbox', { name: 'План дня' }).click();
  await findWidget(second, 'today-plan');
  await expect(placed(settings, 'Топ-3')).toHaveCount(0);
  await placed(settings, 'План дня').getByRole('button', { name: 'Убрать «План дня»' }).click();
  await placed(settings, 'Привычки').getByRole('button', { name: 'Убрать «Привычки»' }).click();
  await expect.poll(() => second.windows().length).toBe(1);
  await second.close();
});

test('монитор отключили: виджет на видимом экране, вернули: на прежнем месте, и после перезапуска тоже', async ({ userData }) => {
  const app = await launch(userData);
  const view = await app.firstWindow();
  const area = await setSecondScreen(app, true);
  await openSettings(view);
  await addWidget(app, view, 'Кампус', 'campus-next');
  await placed(view, 'Кампус').getByRole('radiogroup', { name: 'Монитор: Кампус' }).getByText('Тестовый').click();
  // Место берётся, когда окно уже переехало.
  await expect.poll(async () => (await currentBounds(app, 'campus-next')).x).toBeGreaterThanOrEqual(area.x);
  await placed(view, 'Кампус').getByRole('button', { name: /^Переместить/ }).focus();
  const start = await currentBounds(app, 'campus-next');
  await view.keyboard.press('ArrowLeft');
  await view.keyboard.press('ArrowDown');
  const there = { ...start, x: start.x - 20, y: start.y + 20 };
  await expectBounds(app, 'campus-next', there);
  expect(there.x).toBeGreaterThanOrEqual(area.x);

  await setSecondScreen(app, false);
  await expect(view.getByText('Свой монитор отключён. Виджет вернётся на него сам.')).toBeVisible();
  await expect
    .poll(async () => {
      const here = await currentBounds(app, 'campus-next');
      return here.x + here.width;
    })
    .toBeLessThanOrEqual(area.x + 1);

  await setSecondScreen(app, true);
  await expectBounds(app, 'campus-next', there);
  await expect(view.getByText('Свой монитор отключён.')).toHaveCount(0);
  await app.close();

  // Запуск без монитора и подключение на ходу.
  const second = await launch(userData);
  await findWidget(second, 'campus-next');
  const alone = await currentBounds(second, 'campus-next');
  expect(alone.x + alone.width).toBeLessThanOrEqual(area.x + 1);
  await setSecondScreen(second, true);
  await expectBounds(second, 'campus-next', there);
  await second.close();
});

test('отметка в виджете сразу видна в приложении, и наоборот', async ({ app, view }) => {
  await openSettings(view);
  const top3 = await addWidget(app, view, 'Топ-3', 'today-top3');
  const habits = await addWidget(app, view, 'Привычки', 'goals-habits');

  await view.getByRole('link', { name: 'Цели', exact: true }).click();
  await view.getByRole('button', { name: 'Привычка', exact: true }).click();
  await view.getByRole('dialog').getByLabel('Название').fill('Читать');
  await view.getByRole('dialog').getByRole('button', { name: 'Сохранить' }).click();
  await expect(habits.getByRole('checkbox', { name: 'Читать' })).toBeVisible();

  await habits.getByText('Читать').click();
  await expect(habits.getByRole('checkbox', { name: 'Читать' })).toBeChecked();
  await view.getByRole('link', { name: 'Сегодня', exact: true }).click();
  const inApp = view.locator('[data-widget="goals-habits"]').getByRole('checkbox', { name: 'Читать' });
  await expect(inApp).toBeChecked();
  await view.locator('[data-widget="goals-habits"]').getByText('Читать').click();
  await expect(habits.getByRole('checkbox', { name: 'Читать' })).not.toBeChecked();

  // Форма в маленькое окно не поместится: её открывает главное.
  await top3.getByRole('button', { name: 'Место 1: выбрать главное дело' }).click();
  const form = view.getByRole('dialog', { name: 'Топ-3, место 1' });
  await form.getByRole('textbox', { name: 'Главное дело' }).fill('Сдать эссе');
  await form.getByRole('button', { name: 'Поставить' }).click();
  await view.getByRole('link', { name: 'Сегодня', exact: true }).click();
  const mark = { name: 'Сделано: Сдать эссе' };
  await expect(view.locator('[data-widget="today-top3"]').getByRole('checkbox', mark)).toBeVisible();
  await view.locator('[data-widget="today-top3"]').getByRole('checkbox', mark).click({ force: true });
  await expect(top3.getByRole('checkbox', mark)).toBeChecked();
  await top3.getByRole('checkbox', mark).click({ force: true });
  await expect(view.locator('[data-widget="today-top3"]').getByRole('checkbox', mark)).not.toBeChecked();
});

test('виджету недоступны кампус, ключи и настройки, ссылка открывает раздел в главном окне', async ({ app, view }) => {
  await openSettings(view);
  const widget = await addWidget(app, view, 'Быстрый запуск', 'launcher-quick');
  const seen = await widget.evaluate(async () => {
    const bridge = window.orbita;
    if (!bridge) throw new Error('Нет моста');
    const { desktop } = bridge;
    const id = crypto.randomUUID();
    const attempts: Record<string, () => Promise<unknown>> = {
      'ключ прочитать': () => bridge.secrets.get('github'),
      'ключ записать': () => bridge.secrets.set('github', 'x'),
      'ключ удалить': () => bridge.secrets.delete('github'),
      'вход в кампус': () => bridge.campus.openLogin(),
      'страница кампуса': () => bridge.campus.get('/ru'),
      'выход из кампуса': () => bridge.campus.logout(),
      сеть: () => bridge.http.request(id, { url: 'https://example.com/', method: 'GET', headers: {}, timeoutMs: 1000 }),
      'выбор программы': () => desktop.pickProgram(id),
      'программы ПК': () => desktop.listInstalled(),
      автозапуск: () => desktop.setAutostart(true),
      трей: () => desktop.setCloseToTray(false),
      фон: () => desktop.getBackground(),
      'другие виджеты': () => desktop.widgets.get(),
      'убрать другой': () => desktop.widgets.remove(id),
      'путь вместо id': () => bridge.launcher.openItem('C:\\Windows\\notepad.exe'),
      'файл вместо ссылки': () => bridge.launcher.openUrl('file:///C:/Windows/notepad.exe'),
    };
    const passed: string[] = [];
    for (const [name, run] of Object.entries(attempts)) await run().then(() => passed.push(name), () => undefined);
    const unknown = await bridge.launcher.openItem(id);
    const { process, require } = globalThis as { process?: unknown; require?: unknown };
    return { passed, unknown: unknown.ok, node: [typeof process, typeof require] };
  });
  expect(seen).toEqual({ passed: [], unknown: false, node: ['undefined', 'undefined'] });
  const own = await view.evaluate(() => window.orbita?.desktop.widgetWindow.get().then(() => 'прошло', () => 'отклонено'));
  expect(own).toBe('отклонено');

  // Уйти на другую страницу виджет не может.
  await widget.evaluate(() => {
    location.href = '/settings';
    window.open('https://example.com/');
  });
  await widget.waitForTimeout(500);
  expect(widget.url()).toContain('/widget/launcher-quick');
  expect(app.windows()).toHaveLength(2);

  const campus = await addWidget(app, view, 'Задания кампуса', 'campus-tasks');
  await campus.getByRole('link', { name: 'Открыть кампус' }).click();
  await expect(view).toHaveTitle('Кампус · Орбита');
  await expect(campus.getByRole('heading', { name: 'Задания кампуса' })).toBeVisible();
});

test('ярлык из виджета открывает программу, а о ненайденной говорит', async ({ userData }) => {
  const list = join(userData, 'start-apps.json');
  writeFileSync(list, JSON.stringify([{ Name: 'Claude', AppID: 'Test_1!Claude', Package: 'Test_1' }]));
  // Вместо Проводника безвредная программа Windows без окна: печатает имя ПК и выходит.
  const app = await launch(userData, [], { ORBITA_START_APPS: list, ORBITA_APP_OPENER: 'C:\\Windows\\System32\\hostname.exe' });
  const view = await app.firstWindow();
  await openSettings(view);
  const widget = await addWidget(app, view, 'Быстрый запуск', 'launcher-quick');
  const message = widget.getByRole('status');
  await widget.getByRole('button', { name: 'Chrome' }).click();
  await expect(message).toContainText('Программа на этом ПК не найдена');
  await widget.reload();
  const tile = widget.getByRole('button', { name: 'Claude' });
  await tile.click();
  await expect(tile).toHaveAttribute('aria-busy', 'false');
  await expect(message).toHaveText('');
  await app.close();
});

test('синхронизируется только главная страница, окно виджета в сеть не ходит', async ({ app, view }) => {
  const asked: string[] = [];
  app.context().on('request', (request) => {
    if (request.url().includes('supabase')) asked.push(new URL(request.frame().url()).pathname.split('/')[1] ?? '');
  });
  await fakeSupabase(app.context());
  await openSettings(view);
  await signIn(view);
  await expect(status(view, synced)).toBeVisible();
  const widget = await addWidget(app, view, 'Топ-3', 'today-top3');
  asked.length = 0;
  await widget.reload();
  await expect(widget.locator('main > section')).toBeVisible();
  await button(view, 'Синхронизировать').click();
  await expect.poll(() => asked.length).toBeGreaterThan(0);
  await widget.waitForTimeout(1_500);
  expect(new Set(asked)).toEqual(new Set(['settings']));
});

test('ошибка при расстановке после смены монитора остаётся в журнале, виджеты живут дальше', async ({ app, view }) => {
  await openSettings(view);
  await addWidget(app, view, 'Топ-3', 'today-top3');
  const seen = await app.evaluate(async ({ screen }) => {
    const errors: string[] = [];
    // Со своим слушателем Electron не показывает системное окно с ошибкой.
    process.on('uncaughtException', (error) => errors.push(error.message));
    const real = screen.getAllDisplays.bind(screen);
    let asked = 0;
    screen.getAllDisplays = () => {
      asked++;
      throw new Error('мониторов нет');
    };
    screen.emit('display-removed');
    await new Promise((done) => setTimeout(done, 1_000));
    screen.getAllDisplays = real;
    return { errors, asked: asked > 0 };
  });
  expect(seen).toEqual({ errors: [], asked: true });
  await placed(view, 'Топ-3').getByRole('button', { name: 'Убрать «Топ-3»' }).click();
  await expect.poll(() => app.windows().length).toBe(1);
});

const palettes = { Зелёная: nightScene, Оранжевая: dayScene, Фиолетовая: nightScene } as const;
for (const [palette, scene] of Object.entries(palettes)) {
  test(`снимки для просмотра: ${palette}`, async ({ userData }) => {
    const wallpaper = join(userData, 'wallpaper');
    writeFileSync(wallpaper, samplePicture(1280, 720, scene));
    const app = await launch(userData, [], { ORBITA_WALLPAPER: wallpaper });
    const view = await app.firstWindow();
    await expect(view.locator('main h1')).toBeVisible();
    await seedExternalEvents(view, campusWeek(toIsoDate(new Date())));
    await openSettings(view);
    await view.getByText(palette, { exact: true }).click();
    for (const [title, id] of [
      ['Следующая пара', 'campus-lesson'],
      ['Расписание', 'campus-schedule'],
      ['План дня', 'today-plan'],
      ['Топ-3', 'today-top3'],
      ['Задания кампуса', 'campus-tasks'],
      ['Привычки', 'goals-habits'],
      ['Быстрый запуск', 'launcher-quick'],
    ] as const) {
      const widget = await addWidget(app, view, title, id);
      await expect(widget.locator('canvas')).toBeVisible();
      await widget.waitForTimeout(700);
      await widget.screenshot({ path: `test-results/preview/desktop-${palette}-${id}.png` });
    }
    // Самое прозрачное стекло и самый большой размер.
    const schedule = await findWidget(app, 'campus-schedule');
    await placed(view, 'Расписание').getByText('Огромный').click();
    await placed(view, 'Расписание').getByRole('slider').fill('65');
    await expect(schedule.locator('main')).toHaveAttribute('data-size', 'XL');
    await expect.poll(() => schedule.locator('main').evaluate((main) => main.style.getPropertyValue('--backing'))).toBe('65%');
    await schedule.waitForTimeout(700);
    await schedule.screenshot({ path: `test-results/preview/desktop-${palette}-campus-schedule-XL-65.png` });
    await placed(view, 'Следующая пара').scrollIntoViewIfNeeded();
    await view.screenshot({ path: `test-results/preview/desktop-${palette}-settings.png` });
    await view.getByRole('button', { name: 'Править на рабочем столе' }).click();
    for (const id of ['campus-lesson', 'today-top3']) {
      const widget = await findWidget(app, id);
      await expect(widget.getByRole('group')).toBeVisible();
      await widget.waitForTimeout(500);
      await widget.screenshot({ path: `test-results/preview/desktop-${palette}-${id}-edit.png` });
    }
    await app.close();
  });
}
