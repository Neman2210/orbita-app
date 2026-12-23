import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ElectronApplication, Page } from '@playwright/test';
import { expect, launch, test as base } from './helpers.ts';
import { dayScene, nightScene, samplePicture } from './samplePicture.ts';

const scenes = { dark: samplePicture(1280, 720, nightScene), light: samplePicture(1280, 720, dayScene) };

interface Session {
  app: ElectronApplication;
  page: Page;
}

const test = base.extend<{ open: (picture: Buffer | string | null) => Promise<Session> }>({
  open: async ({ userData }, use) => {
    const apps: ElectronApplication[] = [];
    await use(async (picture) => {
      const file = join(userData, 'wallpaper');
      if (picture !== null) writeFileSync(file, picture);
      const app = await launch(userData, [], { ORBITA_WALLPAPER: picture === null ? '' : file });
      apps.push(app);
      const page = await app.firstWindow();
      await expect(page.locator('main h1')).toBeVisible();
      return { app, page };
    });
    await Promise.all(apps.map((app) => app.close().catch(() => undefined)));
  },
});

const mode = (page: Page) => page.evaluate(() => document.documentElement.dataset.background ?? 'solid');
const wallpaper = (page: Page) => page.locator('canvas');

async function choose(page: Page, title: 'Обычный' | 'Стекло' | 'Прозрачный') {
  await page.getByRole('link', { name: 'Настройки' }).click();
  await page.getByRole('radiogroup', { name: 'Фон окна' }).getByText(title).click();
}

/** Доля непустых точек картинки: канва действительно нарисована. */
const painted = (page: Page) =>
  wallpaper(page).evaluate((canvas: HTMLCanvasElement) => {
    const data = canvas.getContext('2d')?.getImageData(0, 0, canvas.width, canvas.height).data ?? [];
    let filled = 0;
    for (let index = 3; index < data.length; index += 4) if (data[index] === 255) filled += 1;
    return filled / (data.length / 4);
  });

test('режимы переключаются в настройках и кнопкой, окно остаётся тем же', async ({ open }) => {
  const { app, page } = await open(scenes.dark);
  const windowId = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map(({ id }) => id).join());
  const before = await windowId();
  expect(await mode(page)).toBe('solid');

  await choose(page, 'Стекло');
  await expect.poll(() => mode(page)).toBe('glass');
  await expect.poll(() => painted(page)).toBeGreaterThan(0.99);
  await choose(page, 'Прозрачный');
  await expect.poll(() => mode(page)).toBe('clear');
  await expect.poll(() => painted(page)).toBeGreaterThan(0.99);

  const slider = page.getByRole('slider', { name: 'Затемнение обоев' });
  await slider.fill('15');
  expect(await page.evaluate(() => document.documentElement.style.getPropertyValue('--scrim'))).toBe('15%');

  await page.getByRole('button', { name: 'Фон окна: прозрачный. Сменить' }).click();
  await expect(page.getByRole('button', { name: 'Фон окна: обычный. Сменить' })).toBeVisible();
  await expect(wallpaper(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Фон окна: обычный. Сменить' }).click();
  await expect.poll(() => mode(page)).toBe('glass');

  // Окно не пересоздаётся: размер, место и набранный текст не теряются, системная рамка на месте.
  expect(await windowId()).toBe(before);
  expect(
    await app.evaluate(({ BrowserWindow }) => {
      const [window] = BrowserWindow.getAllWindows();
      return [window?.isResizable(), window?.isMaximizable(), window?.isMinimizable(), window?.isMovable()];
    }),
  ).toEqual([true, true, true, true]);
});

test('фон восстанавливается при запуске с первого кадра', async ({ open }) => {
  const first = await open(scenes.dark);
  await choose(first.page, 'Прозрачный');
  await expect.poll(() => mode(first.page)).toBe('clear');
  await first.page.waitForTimeout(300);
  await first.app.close();

  const { page } = await open(scenes.dark);
  await page.addInitScript(() => {
    const seen: string[] = [];
    Object.assign(window, { seen });
    new MutationObserver(() => {
      if (document.querySelector('main')) seen.push(document.documentElement.dataset.background ?? 'solid');
    }).observe(document, { childList: true, subtree: true });
  });
  await page.reload();
  await expect(page.locator('main h1')).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { seen: string[] }).seen.filter((item) => item !== 'clear'))).toEqual([]);
});

test('картинка стоит на месте, когда окно двигают', async ({ open }) => {
  const { app, page } = await open(scenes.dark);
  await choose(page, 'Прозрачный');
  await expect(wallpaper(page)).toBeVisible();
  for (const [x, y] of [
    [40, 30],
    [140, 90],
  ] as const) {
    const expected = await app.evaluate(
      ({ BrowserWindow, screen }, place) => {
        const [window] = BrowserWindow.getAllWindows();
        if (!window) return null;
        window.setBounds({ x: place.x, y: place.y, width: 1000, height: 640 });
        const content = window.getContentBounds();
        const { bounds } = screen.getDisplayMatching(content);
        return { x: bounds.x - content.x, y: bounds.y - content.y };
      },
      { x, y },
    );
    await expect.poll(() => wallpaper(page).evaluate((canvas) => {
      const box = canvas.getBoundingClientRect();
      return { x: Math.round(box.x), y: Math.round(box.y) };
    })).toEqual(expected);
  }
});

test('эффекты прозрачности выключены: обычный фон и объяснение, включили: фон вернулся', async ({ open }) => {
  const { app, page } = await open(scenes.dark);
  const setReduced = (value: boolean) =>
    app.evaluate(({ nativeTheme }, reduced) => {
      Object.defineProperty(nativeTheme, 'prefersReducedTransparency', { value: reduced, configurable: true });
      nativeTheme.emit('updated');
    }, value);
  await setReduced(true);
  await choose(page, 'Стекло');
  await expect(page.getByText(/выключены эффекты прозрачности/)).toBeVisible();
  expect(await mode(page)).toBe('solid');
  await setReduced(false);
  await expect.poll(() => mode(page)).toBe('glass');
  await expect(page.getByText(/выключены эффекты прозрачности/)).toHaveCount(0);
});

test('сплошной цвет вместо картинки и испорченный файл не ломают окно', async ({ open }) => {
  const plain = await open(null);
  await choose(plain.page, 'Прозрачный');
  await expect.poll(() => mode(plain.page)).toBe('clear');
  await expect(wallpaper(plain.page)).toHaveCount(0);
  await plain.app.close();

  const broken = await open('это не картинка');
  await expect(broken.page.getByText('Не удалось открыть картинку обоев.').first()).toHaveCount(0);
  await broken.page.getByRole('link', { name: 'Настройки' }).click();
  await expect(broken.page.getByText('Не удалось открыть картинку обоев.')).toBeVisible();
  expect(await mode(broken.page)).toBe('solid');
});

test('картинка доступна только пока включён фон с обоями', async ({ open }) => {
  const { page } = await open(scenes.dark);
  const status = () => page.evaluate(() => fetch('/__wallpaper').then((response) => response.status));
  expect(await status()).toBe(404);
  await choose(page, 'Стекло');
  await expect.poll(status).toBe(200);
  await choose(page, 'Обычный');
  await expect.poll(status).toBe(404);
});

test('в «Обычном» main не шлёт сообщений о движении окна, повторные включения не удваивают их', async ({ open }) => {
  const { app, page } = await open(scenes.dark);
  await page.evaluate(() => {
    Object.assign(window, { moves: 0 });
    window.orbita?.desktop.onBackground(() => Object.assign(window, { moves: (window as unknown as { moves: number }).moves + 1 }));
  });
  /** Сколько сообщений приходит за один сдвиг окна. */
  const perMove = async () => {
    await page.waitForTimeout(300);
    await page.evaluate(() => Object.assign(window, { moves: 0 }));
    await app.evaluate(({ BrowserWindow }) => {
      const [window] = BrowserWindow.getAllWindows();
      const [x = 0, y = 0] = window?.getPosition() ?? [];
      window?.setPosition(x + 7, y + 5);
    });
    await page.waitForTimeout(300);
    return page.evaluate(() => (window as unknown as { moves: number }).moves);
  };
  expect(await perMove()).toBe(0);
  await choose(page, 'Прозрачный');
  await expect.poll(() => mode(page)).toBe('clear');
  const once = await perMove();
  expect(once).toBeGreaterThan(0);

  // Быстрые щелчки: обычный, стекло, прозрачный, обычный … и остановка на «Прозрачном».
  await page.evaluate(() => {
    const button = document.querySelector<HTMLElement>('header button[aria-label^="Фон окна"]');
    for (let click = 0; click < 9; click++) button?.click();
  });
  await expect(page.getByRole('button', { name: 'Фон окна: прозрачный. Сменить' })).toBeVisible();
  await expect.poll(() => mode(page)).toBe('clear');
  await expect.poll(() => painted(page)).toBeGreaterThan(0.99);
  expect(await perMove()).toBe(once);

  await page.getByRole('button', { name: 'Фон окна: прозрачный. Сменить' }).click();
  await expect.poll(() => mode(page)).toBe('solid');
  expect(await perMove()).toBe(0);
});

test('правка экрана на белых обоях: карточка остаётся тёмной', async ({ open }) => {
  const { page } = await open(samplePicture(320, 180, () => [255, 255, 255]));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await choose(page, 'Прозрачный');
  await page.getByRole('slider', { name: 'Затемнение обоев' }).fill('15');
  await page.getByRole('link', { name: 'Сегодня', exact: true }).click();
  await page.getByRole('button', { name: 'Изменить экран' }).click();
  await expect.poll(() => painted(page)).toBeGreaterThan(0.99);
  await page.screenshot({ path: 'test-results/preview/background-edit-white.png' });
  const card = await page.locator('[data-widget="goals-habits"]').boundingBox();
  if (!card) throw new Error('Виджет не виден');
  // Пустое место внутри карточки, без текста и панели управления.
  const clip = { x: card.x + 30, y: card.y + 60, width: 40, height: 20 };
  const shot = (await page.screenshot({ clip })).toString('base64');
  const brightest = await page.evaluate(async (data) => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(data), (char) => char.charCodeAt(0))]));
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
    context?.drawImage(bitmap, 0, 0);
    const pixels = context?.getImageData(0, 0, bitmap.width, bitmap.height).data ?? [];
    return Math.max(...pixels.filter((_, index) => index % 4 !== 3));
  }, shot);
  expect(brightest).toBeLessThan(80);
});

for (const [scene, suffix] of [
  ['dark', ''],
  ['light', '-light'],
] as const) {
  test(`снимки для просмотра, ${scene}`, async ({ open }) => {
    const { app, page } = await open(scenes[scene]);
    // В невидимом окне переходы CSS стоят на месте, на снимке остался бы их первый кадр.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1440, 780));
    const shoot = async (name: string) => {
      await page.getByRole('link', { name: 'Сегодня', exact: true }).click();
      await page.waitForTimeout(500);
      await page.screenshot({ path: `test-results/preview/background-${name}.png` });
    };
    if (!suffix) await shoot('solid');
    await choose(page, 'Стекло');
    await shoot(`glass${suffix}`);
    await choose(page, 'Прозрачный');
    if (suffix) await page.screenshot({ path: 'test-results/preview/background-settings-light.png' });
    await shoot(`clear${suffix}`);
  });
}
