import type { ElectronApplication, Page } from '@playwright/test';
import { expect } from './helpers.ts';

export type Bounds = { x: number; y: number; width: number; height: number };

export async function openSettings(view: Page) {
  await view.getByRole('link', { name: 'Настройки' }).click();
  await expect(view.getByRole('button', { name: 'Добавить виджет' })).toBeVisible();
}

export const placed = (view: Page, title: string) =>
  view.getByRole('list', { name: 'Виджеты на рабочем столе' }).getByRole('listitem', { name: title, exact: true });

export async function findWidget(app: ElectronApplication, id: string): Promise<Page> {
  const find = () => app.windows().find((page) => page.url().includes(`/widget/${id}?`));
  await expect.poll(() => find() !== undefined).toBe(true);
  const page = find();
  if (!page) throw new Error(`Нет окна ${id}`);
  await expect(page.locator('main section').first()).toBeVisible();
  return page;
}

/** Кнопка «Скрыть виджеты». Мониторов в тестах бывает два, порядок окон не важен. */
export async function hideButton(app: ElectronApplication): Promise<Page> {
  const find = () => app.windows().find((page) => page.url().includes('/widget/hide?'));
  await expect.poll(() => find() !== undefined).toBe(true);
  const page = find();
  if (!page) throw new Error('Нет кнопки');
  await expect(page.getByRole('button')).toBeVisible();
  return page;
}

export async function addWidget(app: ElectronApplication, view: Page, title: string, id: string): Promise<Page> {
  await view.getByRole('button', { name: 'Добавить виджет' }).click();
  await view.getByRole('menuitem', { name: title, exact: true }).click();
  await expect(placed(view, title)).toBeVisible();
  return findWidget(app, id);
}

export const boundsOf = (app: ElectronApplication, id: string): Promise<Bounds | undefined> =>
  app.evaluate(
    ({ BrowserWindow }, part) =>
      BrowserWindow.getAllWindows()
        .find((window) => window.webContents.getURL().includes(part))
        ?.getBounds(),
    `/widget/${id}?`,
  );

/** При масштабе Windows 125% место и размер округляются на пиксель-два, у разных окон по-своему. */
export async function expectBounds(app: ElectronApplication, id: string, expected: Bounds) {
  const near = (actual: Bounds | undefined) =>
    actual !== undefined && (['x', 'y', 'width', 'height'] as const).every((key) => Math.abs(actual[key] - expected[key]) <= 2);
  await expect
    .poll(async () => {
      const actual = await boundsOf(app, id);
      return near(actual) ? expected : actual;
    })
    .toEqual(expected);
}

export async function currentBounds(app: ElectronApplication, id: string): Promise<Bounds> {
  const bounds = await boundsOf(app, id);
  if (!bounds) throw new Error(`Нет окна ${id}`);
  return bounds;
}

/** Тянет мышью. Окно едет вместе с курсором, поэтому на странице курсор возвращается к исходной точке. */
export async function drag(app: ElectronApplication, widget: Page, id: string, mode: 'move' | 'resize' | 'left', dx: number, dy: number) {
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
      : mode === 'left'
        ? { ...before, x: before.x + dx, width: before.width - dx }
        : { ...before, width: before.width + dx, height: before.height + dy };
  await expectBounds(app, id, after);
  if (mode !== 'resize') await widget.mouse.move(from.x, from.y);
  return after;
}

/** Монитор 1920×1080 с панелью задач вместо настоящего. */
export const setScreen = (app: ElectronApplication, width = 1920, height = 1080) =>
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

/** Делает вид, что справа подключён ещё один монитор, или убирает его. */
export const setSecondScreen = (app: ElectronApplication, connected: boolean): Promise<Bounds> =>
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

/** Цвета точек на снимке самой страницы, RGBA. Пустое место прозрачно: ни обоев, ни экрана владельца на снимке нет. */
export async function colorsIn(page: Page, clip: Bounds): Promise<[number, number, number, number][]> {
  const image = await page.screenshot({ omitBackground: true, clip, scale: 'css' });
  return page.evaluate(async (bytes) => {
    const picture = await createImageBitmap(new Blob([Uint8Array.from(atob(bytes), (one) => one.charCodeAt(0))]));
    const context = new OffscreenCanvas(picture.width, picture.height).getContext('2d');
    if (!context) throw new Error('Нет холста');
    context.drawImage(picture, 0, 0);
    const { data } = context.getImageData(0, 0, picture.width, picture.height);
    return Array.from({ length: data.length / 4 }, (_, at) => [...data.slice(at * 4, at * 4 + 4)] as [number, number, number, number]);
  }, image.toString('base64'));
}
