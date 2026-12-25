import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ElectronApplication, Page } from '@playwright/test';
import { toIsoDate } from '../../src/lib/date.ts';
import { campusWeek } from '../../src/test/externalFixture.ts';
import { seedExternalEvents } from '../helpers.ts';
import { expect, launch, test } from './helpers.ts';
import { dayScene, nightScene, samplePicture } from './samplePicture.ts';
import { currentBounds, drag, expectBounds, findWidget, openSettings, placed, setSecondScreen } from './widgetWindows.ts';

// Невидимое окно рисует около кадра в секунду, поэтому каждое нажатие занимает до двух секунд.
test.describe.configure({ timeout: 240_000 });

const row = (view: Page) => placed(view, 'Сегодня');
const tile = (page: Page, id: string) => page.locator(`main [data-widget="${id}"]`);
const tilesOf = (page: Page) =>
  page.locator('main [data-widget]').evaluateAll((all) =>
    all.map((one) => `${one.getAttribute('data-widget')} ${one.getAttribute('data-size')}`),
  );
const workArea = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow, screen }) => {
    const main = BrowserWindow.getAllWindows().find((window) => !window.webContents.getURL().includes('/widget/'));
    if (!main) throw new Error('Нет главного окна');
    return screen.getDisplayMatching(main.getBounds()).workArea;
  });

async function putToday(app: ElectronApplication, view: Page): Promise<Page> {
  await openSettings(view);
  await view.getByRole('button', { name: 'Положить «Сегодня» на рабочий стол' }).click();
  await expect(row(view)).toBeVisible();
  return findWidget(app, 'today');
}

test('включить, отодвинуть край, перезапустить, выключить', async ({ userData }) => {
  const app = await launch(userData);
  const view = await app.firstWindow();
  const today = await putToday(app, view);
  await expectBounds(app, 'today', await workArea(app));
  await expect(view.getByRole('button', { name: 'Положить «Сегодня» на рабочий стол' })).toHaveCount(0);
  // Ни меню, ни шапки, ни правки раскладки.
  await expect(tile(today, 'today-date').getByRole('heading', { level: 1 })).toBeVisible();
  await expect(today.getByRole('navigation')).toHaveCount(0);
  await expect(today.getByRole('button', { name: 'Изменить экран' })).toHaveCount(0);
  const kind = await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows().find((one) => one.webContents.getURL().includes('/widget/today?'));
    return window && [window.isFocusable(), window.isAlwaysOnTop(), window.isResizable()];
  });
  expect(kind).toEqual([false, false, false]);

  // Вторая не появляется, виджет в страницу не превращается.
  const refused = await view.evaluate(async () => {
    const api = window.orbita?.desktop.widgets;
    if (!api) throw new Error('Нет моста');
    await api.add('today', 'XL', false);
    await api.add('today-top3', 'S', false);
    const { widgets } = await api.get();
    const change = (from: string, to: string) =>
      api.update(widgets.find(({ widget }) => widget === from)?.id ?? '', { widget: to }).then(() => 'прошло', () => 'отклонено');
    return [widgets.length, await change('today', 'today-plan'), await change('today-top3', 'today')];
  });
  expect(refused).toEqual([2, 'отклонено', 'отклонено']);
  await placed(view, 'Топ-3').getByRole('button', { name: 'Убрать «Топ-3»' }).click();

  await view.getByRole('button', { name: 'Править на рабочем столе' }).click();
  await expect(today.getByRole('group', { name: 'Правка: Сегодня' })).toBeVisible();
  await drag(app, today, 'today', 'left', 220, 0);
  await today.mouse.up();
  const smaller = await drag(app, today, 'today', 'resize', -300, -200);
  await today.mouse.up();
  await expectBounds(app, 'today', smaller);
  const panel = app.windows().find((page) => page.url().includes('/widget/panel?'));
  if (!panel) throw new Error('Нет панели правки');
  await panel.getByRole('button', { name: 'Готово' }).click();
  await expect(today.getByRole('group', { name: 'Правка: Сегодня' })).toHaveCount(0);

  // То же с клавиатуры из настроек.
  await row(view).getByRole('button', { name: /^Отодвинуть левый край/ }).focus();
  await view.keyboard.press('ArrowRight');
  const final = { ...smaller, x: smaller.x + 20, width: smaller.width - 20 };
  await expectBounds(app, 'today', final);
  await app.close();

  const second = await launch(userData);
  const again = await findWidget(second, 'today');
  await expectBounds(second, 'today', final);
  await expect(tile(again, 'today-date')).toBeVisible();
  const settings = second.windows().find((page) => !page.url().includes('/widget/'));
  if (!settings) throw new Error('Нет главного окна');
  await openSettings(settings);
  await row(settings).getByRole('button', { name: 'Убрать «Сегодня»' }).click();
  await expect.poll(() => second.windows().length).toBe(1);
  await expect(settings.getByRole('button', { name: 'Положить «Сегодня» на рабочий стол' })).toBeVisible();
  await second.close();
});

test('отметка и раскладка общие с приложением', async ({ app, view }) => {
  await view.evaluate(() => window.orbita?.desktop.widgets.add('today', 'XL', false));
  const today = await findWidget(app, 'today');
  await expect.poll(() => tilesOf(today)).toEqual(await tilesOf(view));

  await tile(view, 'today-top3').getByRole('button', { name: 'Место 1: выбрать главное дело' }).click();
  const form = view.getByRole('dialog', { name: 'Топ-3, место 1' });
  await form.getByRole('textbox', { name: 'Главное дело' }).fill('Сдать эссе');
  await form.getByRole('button', { name: 'Поставить' }).click();
  const mark = { name: 'Сделано: Сдать эссе' };
  const [here, there] = [tile(view, 'today-top3').getByRole('checkbox', mark), tile(today, 'today-top3').getByRole('checkbox', mark)];
  await there.click({ force: true });
  await expect(here).toBeChecked();
  await here.click({ force: true });
  await expect(there).not.toBeChecked();

  // Правка в приложении: порядок, размер и скрытие сразу видны на столе.
  const before = await tilesOf(view);
  await view.getByRole('button', { name: 'Изменить экран' }).click();
  await tile(view, 'today-top3').getByRole('button', { name: /^Скрыть/ }).click();
  await tile(view, 'today-plan').getByRole('button', { name: /^Размер «План дня»/ }).click();
  await view.getByRole('menuitemcheckbox', { name: 'Огромный' }).click();
  await tile(view, 'today-inbox').locator('[data-grip]').focus();
  await view.keyboard.press('ArrowLeft');
  await view.getByRole('button', { name: 'Готово' }).click();
  const after = await tilesOf(view);
  expect(after).not.toEqual(before);
  expect(after).toContain('today-plan XL');
  await expect.poll(() => tilesOf(today)).toEqual(after);

  // Форма нового дела открывается в приложении.
  await tile(today, 'today-plan').getByRole('button', { name: 'Новое дело' }).click();
  await expect(view.getByRole('dialog', { name: 'Новое дело' })).toBeVisible();
  await expect(today.getByRole('dialog')).toHaveCount(0);
});

test('поле ввода: печатают в окне поверх карточки, набранное сразу на странице и в приложении', async ({ app, view }) => {
  // В маленьком размере поля нет, только кнопка.
  await view.getByRole('button', { name: 'Изменить экран' }).click();
  await tile(view, 'today-inbox').getByRole('button', { name: /^Размер «Разгрузи голову»/ }).click();
  await view.getByRole('menuitemcheckbox', { name: 'Средний' }).click();
  await view.getByRole('button', { name: 'Готово' }).click();
  await view.evaluate(() => window.orbita?.desktop.widgets.add('today', 'XL', false));
  const today = await findWidget(app, 'today');

  const field = tile(today, 'today-inbox').getByRole('textbox', { name: 'Что сделать' });
  await field.click();
  const typing = await findWidget(app, 'today-inbox');
  const input = typing.getByRole('textbox', { name: 'Что сделать' });
  await expect(input).toBeFocused();
  await expect(field).not.toBeFocused();

  // Окно ровно на месте карточки.
  const [page, box] = [await currentBounds(app, 'today'), await tile(today, 'today-inbox').boundingBox()];
  if (!box) throw new Error('Карточка не видна');
  const around = (part: { x: number; y: number; width: number; height: number }) => ({
    x: Math.round(page.x + part.x),
    y: Math.round(page.y + part.y),
    width: Math.round(part.width),
    height: Math.round(part.height),
  });
  await expectBounds(app, 'today-inbox', around(box));

  await typing.keyboard.type('купить цветы');
  await typing.keyboard.press('Enter');
  await expect(input).toHaveValue('');
  await expect(tile(today, 'today-inbox').getByRole('button', { name: 'купить цветы' })).toBeVisible();
  await expect(tile(view, 'today-inbox').getByRole('button', { name: 'купить цветы' })).toBeVisible();

  // Повторное нажатие берёт то же окно, недописанное в нём осталось.
  await typing.keyboard.type('позвон');
  await field.click();
  await expect(input).toHaveValue('позвон');
  // Ещё страница и кнопка «Скрыть виджеты».
  expect(app.windows()).toHaveLength(4);
  // Виджетом рабочего стола оно не считается и уходит вместе со страницей.
  expect(await view.evaluate(async () => (await window.orbita?.desktop.widgets.get())?.widgets.length)).toBe(1);
  await openSettings(view);
  await row(view).getByRole('button', { name: 'Убрать «Сегодня»' }).click();
  await expect.poll(() => app.windows().length).toBe(1);
});

test('прав у страницы не больше, чем у виджета, и фокуса ей не дают', async ({ app, view }) => {
  const asked: string[] = [];
  app.context().on('request', (request) => {
    if (request.url().includes('supabase')) asked.push(request.url());
  });
  await view.evaluate(async () => {
    await window.orbita?.desktop.widgets.add('today', 'XL', false);
    await window.orbita?.desktop.widgets.add('today-top3', 'S', false);
  });
  const today = await findWidget(app, 'today');
  const widget = await findWidget(app, 'today-top3');
  const attempts = (page: Page) =>
    page.evaluate(async () => {
      const bridge = window.orbita;
      if (!bridge) throw new Error('Нет моста');
      const { desktop } = bridge;
      const id = crypto.randomUUID();
      const all: Record<string, () => Promise<unknown>> = {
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
        'добавить виджет': () => desktop.widgets.add('today-plan', 'S', false),
        'начать правку': () => desktop.widgets.setEditing(true),
        'сдвинуть себя': () => desktop.widgetWindow.drag({ mode: 'left', dx: 50, dy: 0 }, true),
        'убрать себя': () => desktop.widgetWindow.remove(),
        фокус: () => desktop.widgetWindow.focus(),
        'страница в странице': () => desktop.widgetWindow.type({ widget: 'today', size: 'M', x: 0, y: 0, width: 300, height: 300 }),
        'печатать мимо страницы': () => desktop.widgetWindow.type({ widget: 'today-inbox', size: 'M', x: 9000, y: 0, width: 300, height: 300 }),
        'раздел мимо приложения': () => bridge.openSection('//example.com'),
      };
      const passed: string[] = [];
      for (const [name, run] of Object.entries(all)) await run().then(() => passed.push(name), () => undefined);
      return passed;
    });
  expect(await attempts(today)).toEqual([]);
  // Обычному виджету можно попросить фокус, а печатать в чужом окне нельзя.
  expect(await attempts(widget)).toEqual(['фокус']);
  expect(app.windows()).toHaveLength(4);

  await today.evaluate(() => {
    location.href = '/settings';
    window.open('https://example.com/');
  });
  await today.waitForTimeout(500);
  expect(today.url()).toContain('/widget/today?');
  expect(asked).toEqual([]);
});

test('монитор отключили: страница на основном целиком, вернули: на прежнем месте; новое разрешение занимает целиком', async ({ app, view }) => {
  const area = await setSecondScreen(app, true);
  await putToday(app, view);
  const main = await workArea(app);
  await row(view).getByRole('radiogroup', { name: 'Монитор: Сегодня' }).getByText('Тестовый').click();
  await expectBounds(app, 'today', area);
  await row(view).getByRole('button', { name: /^Отодвинуть левый край/ }).focus();
  await view.keyboard.press('ArrowRight');
  const there = { ...area, x: area.x + 20, width: area.width - 20 };
  await expectBounds(app, 'today', there);
  await setSecondScreen(app, false);
  await expect(view.getByText('Свой монитор отключён. Страница вернётся на него сама.')).toBeVisible();
  await expectBounds(app, 'today', main);
  await setSecondScreen(app, true);
  await expectBounds(app, 'today', there);
  await row(view).getByRole('radiogroup', { name: 'Монитор: Сегодня' }).getByText('(основной)').click();
  await expectBounds(app, 'today', main);

  // Другое разрешение или масштаб основного.
  await app.evaluate(({ screen }) => {
    const all = screen.getAllDisplays().map((one) => ({ ...one, workArea: { ...one.workArea, width: 1280, height: 680 } }));
    screen.getAllDisplays = () => all;
    screen.emit('display-metrics-changed');
  });
  await expectBounds(app, 'today', { ...main, width: 1280, height: 680 });
});

const problems = (page: Page) =>
  page.evaluate(() => {
    const main = document.querySelector('main');
    const tiles = [...document.querySelectorAll<HTMLElement>('main [data-widget]')];
    const inside = tiles.filter((one) => {
      const [outer, inner] = [one.getBoundingClientRect(), one.firstElementChild?.getBoundingClientRect()];
      return !inner || inner.width > outer.width + 1 || inner.height > outer.height + 1;
    });
    return {
      side: [document.documentElement, main].map((one) => (one ? one.scrollWidth - one.clientWidth : -1)),
      page: document.documentElement.scrollHeight - document.documentElement.clientHeight,
      bar: main ? main.offsetWidth - main.clientWidth : -1,
      outside: inside.map((one) => one.dataset.widget),
    };
  });

const palettes = { Зелёная: nightScene, Оранжевая: dayScene, Фиолетовая: nightScene } as const;
for (const [palette, scene] of Object.entries(palettes)) {
  test(`снимки страницы: ${palette}`, async ({ userData }) => {
    const wallpaper = join(userData, 'wallpaper');
    writeFileSync(wallpaper, samplePicture(1920, 1080, scene));
    const app = await launch(userData, [], { ORBITA_WALLPAPER: wallpaper });
    const view = await app.firstWindow();
    await expect(view.locator('main h1')).toBeVisible();
    await seedExternalEvents(view, campusWeek(toIsoDate(new Date())));
    await openSettings(view);
    await view.getByText(palette, { exact: true }).click();
    for (const [name, width, height] of [
      ['1920', 1920, 1040],
      ['column', 390, 1040],
      ['4k', 3840, 2112],
    ] as const) {
      await app.evaluate(
        ({ screen }, size) => {
          const [first] = screen.getAllDisplays();
          if (!first) throw new Error('Нет монитора');
          const one = { ...first, bounds: { x: 0, y: 0, width: size.width, height: size.height + 48 }, workArea: { x: 0, y: 0, ...size } };
          screen.getAllDisplays = () => [one];
          screen.getPrimaryDisplay = () => one;
          screen.getDisplayMatching = () => one;
          screen.emit('display-metrics-changed');
        },
        { width, height },
      );
      if (name === '1920') {
        await view.evaluate(async () => {
          await window.orbita?.desktop.widgets.setLook({ background: 'glass' });
          await window.orbita?.desktop.widgets.add('today', 'XL', false);
        });
      }
      const today = await findWidget(app, 'today');
      // При масштабе Windows 125% размер округляется на пиксель.
      const near = ([w, h]: readonly [number, number]) => Math.abs(w - width) <= 1 && Math.abs(h - height) <= 1;
      await expect.poll(async () => near(await today.evaluate(() => [innerWidth, innerHeight] as const))).toBe(true);
      await expect.poll(() => today.locator('main').evaluate((main) => main.style.getPropertyValue('--glass-image'))).toContain('blob:');
      // Под прозрачным окном на снимке пусто: кладём туда те же обои.
      await today.evaluate((size) => {
        document.documentElement.style.background = `url("/__wallpaper") 0 0 / ${size}`;
      }, `${width}px ${height + 48}px`);
      await today.waitForTimeout(900);
      expect(await problems(today)).toMatchObject({ side: [0, 0], bar: 0, outside: [] });
      await today.screenshot({ path: `test-results/preview/today-${palette}-${name}.png` });
      await today.locator('main').evaluate((main) => main.scrollTo(0, main.scrollHeight));
      await today.waitForTimeout(400);
      await today.screenshot({ path: `test-results/preview/today-${palette}-${name}-end.png` });
    }
    // Настройки, правка на столе и окно для ввода.
    await row(view).scrollIntoViewIfNeeded();
    await view.waitForTimeout(500);
    await view.screenshot({ path: `test-results/preview/today-${palette}-settings.png` });
    const today = await findWidget(app, 'today');
    await view.getByRole('button', { name: 'Править на рабочем столе' }).click();
    await expect(today.getByRole('group', { name: 'Правка: Сегодня' })).toBeVisible();
    await today.waitForTimeout(500);
    await today.screenshot({ path: `test-results/preview/today-${palette}-edit.png` });
    await view.getByRole('button', { name: 'Готово' }).click();
    await today.evaluate(() =>
      window.orbita?.desktop.widgetWindow.type({ widget: 'today-inbox', size: 'M', x: 40, y: 40, width: 460, height: 380 }),
    );
    const card = await findWidget(app, 'today-inbox');
    await expect(card.getByRole('textbox', { name: 'Что сделать' })).toBeFocused();
    await card.keyboard.type('стоматолог вт 16:00');
    await card.waitForTimeout(700);
    await card.screenshot({ path: `test-results/preview/today-${palette}-typing.png` });
    await app.close();
  });
}
