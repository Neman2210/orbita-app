import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ElectronApplication, Page } from '@playwright/test';
import { expect, launch, test } from './helpers.ts';
import { addWidget, boundsOf, currentBounds, findWidget, hideButton, openSettings, placed, setSecondScreen } from './widgetWindows.ts';

// Видны ли окна по-настоящему, проверяет layer.spec.ts на запасном столе. Здесь состояние, файл и права.
test.describe.configure({ timeout: 180_000 });

const toggle = (view: Page) => view.getByRole('switch', { name: 'Скрыть все виджеты' });
const ids = (app: ElectronApplication) =>
  app
    .windows()
    .map((page) => /\/widget\/([a-z0-9-]+)\?/.exec(page.url())?.[1] ?? 'главное')
    .sort();
const saved = (userData: string) => (JSON.parse(readFileSync(join(userData, 'widgets.json'), 'utf8')) as { hidden: boolean }).hidden;

test('скрыть кнопкой, перезапустить, сменить монитор, вернуть: места те же, данных до возврата нет', async ({ userData }) => {
  let app = await launch(userData);
  let view = await app.firstWindow();
  await openSettings(view);
  await expect(toggle(view)).toHaveCount(0);
  expect(ids(app)).toEqual(['главное']);
  await addWidget(app, view, 'Топ-3', 'today-top3');
  await addWidget(app, view, 'Привычки', 'goals-habits');
  const before = [await currentBounds(app, 'today-top3'), await currentBounds(app, 'goals-habits')];
  let button = await hideButton(app);

  // У самого края рабочей области и не на виджете.
  const [at, area] = [await currentBounds(app, 'hide'), await app.evaluate(({ screen }) => screen.getPrimaryDisplay().workArea)];
  expect(at.width).toBeLessThanOrEqual(14);
  expect(Math.min(Math.abs(at.x - area.x), Math.abs(area.x + area.width - at.x - at.width))).toBeLessThanOrEqual(2);
  for (const one of before) expect(at.x >= one.x + one.width || at.x + at.width <= one.x || at.y >= one.y + one.height).toBe(true);

  await expect(toggle(view)).not.toBeChecked();
  await expect(view.getByText('Ctrl + Alt + Ё')).toBeVisible();
  await button.getByRole('button', { name: 'Скрыть виджеты' }).click();
  await expect(toggle(view)).toBeChecked();
  await expect(button.getByRole('button', { name: 'Показать виджеты' })).toBeVisible();
  await expect.poll(() => saved(userData)).toBe(true);
  // С клавиатуры из настроек то же самое.
  await toggle(view).focus();
  await view.keyboard.press('Space');
  await expect(button.getByRole('button', { name: 'Скрыть виджеты' })).toBeVisible();
  await expect(toggle(view)).not.toBeChecked();
  await view.keyboard.press('Space');
  await expect(toggle(view)).toBeChecked();
  await expect.poll(() => saved(userData)).toBe(true);
  await app.close();

  app = await launch(userData);
  view = await app.firstWindow();
  button = await hideButton(app);
  await setSecondScreen(app, true);
  await setSecondScreen(app, false);
  await app.evaluate(({ screen }) => void screen.emit('display-metrics-changed'));
  await openSettings(view);
  await expect(toggle(view)).toBeChecked();
  await view.waitForTimeout(1_000);
  // Окна с данными даже не созданы.
  expect(ids(app)).toEqual(['hide', 'главное']);
  await button.getByRole('button', { name: 'Показать виджеты' }).click();
  await findWidget(app, 'today-top3');
  await findWidget(app, 'goals-habits');
  await expect.poll(async () => [await boundsOf(app, 'today-top3'), await boundsOf(app, 'goals-habits')]).toEqual(before);
  await expect.poll(() => saved(userData)).toBe(false);
  await app.close();
});

test('новый виджет и правка сначала возвращают всё; кнопка на каждом нужном мониторе и уходит с последним виджетом', async ({ userData }) => {
  let app = await launch(userData);
  let view = await app.firstWindow();
  await openSettings(view);
  await addWidget(app, view, 'Топ-3', 'today-top3');
  await toggle(view).focus();
  await view.keyboard.press('Space');
  await expect.poll(() => saved(userData)).toBe(true);
  await app.close();

  app = await launch(userData);
  view = await app.firstWindow();
  await hideButton(app);
  await openSettings(view);
  await expect(toggle(view)).toBeChecked();
  await addWidget(app, view, 'Привычки', 'goals-habits');
  await findWidget(app, 'today-top3');
  await expect(toggle(view)).not.toBeChecked();
  await expect.poll(() => saved(userData)).toBe(false);

  await toggle(view).focus();
  await view.keyboard.press('Space');
  await expect(toggle(view)).toBeChecked();
  await view.getByRole('button', { name: 'Править на рабочем столе' }).click();
  await expect(toggle(view)).not.toBeChecked();
  // В правке вместо кнопки панель.
  await expect.poll(() => ids(app)).toEqual(['goals-habits', 'panel', 'shadow', 'today-top3', 'главное']);
  // Спрятали посреди правки: правка кончилась.
  await toggle(view).focus();
  await view.keyboard.press('Space');
  await expect(view.getByRole('button', { name: 'Править на рабочем столе' })).toBeVisible();
  await expect.poll(() => ids(app)).toEqual(['goals-habits', 'hide', 'today-top3', 'главное']);
  await expect.poll(() => saved(userData)).toBe(true);

  await setSecondScreen(app, true);
  await placed(view, 'Привычки').getByRole('radiogroup', { name: 'Монитор: Привычки' }).getByText('Тестовый').click();
  await expect.poll(() => ids(app).filter((id) => id === 'hide').length).toBe(2);
  await setSecondScreen(app, false);
  await expect.poll(() => ids(app).filter((id) => id === 'hide').length).toBe(1);
  for (const title of ['Привычки', 'Топ-3']) await placed(view, title).getByRole('button', { name: `Убрать «${title}»` }).click();
  await expect.poll(() => ids(app)).toEqual(['главное']);
  await app.close();
});

test('закрытая кнопка открывается заново и скрывать не мешает', async ({ app, view, userData }) => {
  await openSettings(view);
  await addWidget(app, view, 'Топ-3', 'today-top3');
  const closed = (await hideButton(app)).waitForEvent('close');
  await app.evaluate(({ BrowserWindow, screen }) => {
    BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes('/widget/hide?'))?.destroy();
    screen.emit('display-metrics-changed');
  });
  await closed;
  await expect.poll(() => ids(app)).toEqual(['hide', 'today-top3', 'главное']);
  const button = await hideButton(app);
  await button.getByRole('button', { name: 'Скрыть виджеты' }).click();
  await expect(toggle(view)).toBeChecked();
  await expect.poll(() => saved(userData)).toBe(true);
});

test('право скрывать только у кнопки, других прав у неё нет', async ({ app, view }) => {
  await openSettings(view);
  const widget = await addWidget(app, view, 'Топ-3', 'today-top3');
  const button = await hideButton(app);
  const attempts = (page: Page) =>
    page.evaluate(async () => {
      const bridge = window.orbita;
      if (!bridge) throw new Error('Нет моста');
      const { desktop } = bridge;
      const all: Record<string, () => Promise<unknown>> = {
        'скрыть как кнопка': () => desktop.widgetWindow.setHidden(false),
        'скрыть как настройки': () => desktop.widgets.setHidden(true),
        виджеты: () => desktop.widgets.get(),
        правка: () => desktop.widgets.setEditing(true),
        ключ: () => bridge.secrets.get('github'),
        кампус: () => bridge.campus.get('/ru'),
        сеть: () => bridge.http.request('1', { url: 'https://example.com/', method: 'GET', timeoutMs: 1000 }),
        ярлык: () => bridge.launcher.openItem(crypto.randomUUID()),
        раздел: () => bridge.openSection('/today'),
        убрать: () => desktop.widgetWindow.remove(),
        сдвинуть: () => desktop.widgetWindow.drag({ mode: 'move', dx: 9, dy: 0 }, true),
        'закончить правку': () => desktop.widgetWindow.finishEditing(),
      };
      const passed: string[] = [];
      for (const [name, run] of Object.entries(all)) await run().then(() => passed.push(name), () => undefined);
      return passed;
    });
  expect(await attempts(button)).toEqual(['скрыть как кнопка']);
  expect(await attempts(widget)).toEqual(['ярлык', 'раздел', 'закончить правку']);
  expect(await view.evaluate(() => window.orbita?.desktop.widgetWindow.setHidden(true).then(() => 'прошло', () => 'отклонено'))).toBe('отклонено');
});
