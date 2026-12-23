import AxeBuilder from '@axe-core/playwright';
import { expect, expectNoSideScroll, goTo, isPhone, openApp, reloadOffline, sections, test } from './helpers.ts';

test('все разделы открываются через меню', async ({ page }) => {
  await openApp(page);
  for (const { title, path } of [...sections].reverse()) {
    await goTo(page, title);
    await expect(page).toHaveURL(path);
    await expect(page.locator('main h1')).toBeVisible();
    await expectNoSideScroll(page);
  }
});

test('раздел открывается по прямой ссылке, неизвестный адрес ведёт на «Сегодня»', async ({ page }) => {
  for (const { path, title } of sections) {
    await openApp(page, path);
    await expect(page).toHaveTitle(`${title} · Орбита`);
  }
  await openApp(page, '/unknown');
  await expect(page).toHaveURL('/today');
});

test('меню стоит сверху на ПК и снизу на телефоне', async ({ page }) => {
  await openApp(page);
  const box = await page.getByRole('navigation', { name: 'Разделы' }).boundingBox();
  const height = page.viewportSize()?.height ?? 0;
  if (!box) throw new Error('Меню не видно');
  if (isPhone(page)) expect(box.y + box.height).toBeGreaterThan(height - 40);
  else expect(box.y).toBeLessThan(40);
});

test('палитра и свой цвет сохраняются после перезагрузки', async ({ page }) => {
  const accent = () => page.evaluate(() => document.documentElement.style.getPropertyValue('--vivid'));
  await openApp(page, '/settings');
  const seen = new Set([await accent()]);

  const palettes = ['Сине-голубая', 'Красная', 'Оранжевая', 'Фиолетовая', 'Розовая', 'Жёлтая', 'Графит'];
  for (const name of palettes) {
    await page.getByText(name, { exact: true }).click();
    await expect(page.getByRole('radio', { name })).toBeChecked();
    seen.add(await accent());
  }
  expect(seen.size).toBe(palettes.length + 1);

  await page.getByText('Красная', { exact: true }).click();
  const red = await accent();
  await page.reload();
  await expect(page.getByRole('radio', { name: 'Красная' })).toBeChecked();
  expect(await accent()).toBe(red);

  await page.getByText('Свой цвет', { exact: true }).click();
  await page.getByLabel('Выбрать цвет').fill('#00aaff');
  const custom = await accent();
  expect(custom).not.toBe(red);
  await page.reload();
  await expect(page.getByLabel('Выбрать цвет')).toHaveValue('#00aaff');
  expect(await accent()).toBe(custom);
});

test('выбор цвета сохраняется в базе, а не только в кеше страницы', async ({ page }) => {
  await openApp(page, '/settings');
  await page.getByText('Розовая', { exact: true }).click();
  await expect(page.getByRole('radio', { name: 'Розовая' })).toBeChecked();
  await page.waitForTimeout(300);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.getByRole('radio', { name: 'Розовая' })).toBeChecked();
});

test('скрытый виджет не возвращается после перезагрузки, пока его не включат', async ({ page }) => {
  await openApp(page);
  const widget = page.locator('[data-widget="campus.deadlines"]');
  await expect(widget).toBeVisible();

  await page.getByRole('button', { name: 'Выбрать виджеты' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText('Кампус', { exact: true }).click();
  await expect(widget).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);

  await page.reload();
  await expect(page.locator('[data-widget="today.date"]')).toBeVisible();
  await expect(widget).toHaveCount(0);

  await goTo(page, 'Настройки');
  await page.getByRole('switch', { name: 'Кампус' }).press('Space');
  await goTo(page, 'Сегодня');
  await expect(widget).toBeVisible();
});

test('после первой загрузки всё открывается без сети', async ({ page }) => {
  await openApp(page);
  await reloadOffline(page);
  for (const { path, title } of sections) {
    await page.goto(path);
    await expect(page).toHaveTitle(`${title} · Орбита`);
    await expect(page.locator('main h1')).toBeVisible();
  }
  const fonts = await page.evaluate(async () => {
    const families = ['Sofia Sans Extra Condensed', 'Onest', 'Martian Mono'];
    await Promise.all(families.map((family) => document.fonts.load(`500 16px "${family}"`, 'Дa')));
    return families.map((family) => [...document.fonts].some((face) => face.family.includes(family) && face.status === 'loaded'));
  });
  expect(fonts).toEqual([true, true, true]);
});

test('карточки не накладываются и не обрезают содержимое', async ({ page }) => {
  const widths = isPhone(page) ? [360, 390, 430] : [768, 900, 1100, 1280, 1440, 1920];
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    await openApp(page);
    await expectNoSideScroll(page);
    const problems = await page.locator('[data-widget]').evaluateAll((slots) => {
      const boxes = slots.map((slot) => ({ id: slot.getAttribute('data-widget'), box: slot.getBoundingClientRect() }));
      const overlaps = boxes.flatMap((a, index) =>
        boxes
          .slice(index + 1)
          .filter(
            (b) =>
              a.box.left < b.box.right - 1 &&
              b.box.left < a.box.right - 1 &&
              a.box.top < b.box.bottom - 1 &&
              b.box.top < a.box.bottom - 1,
          )
          .map((b) => `${a.id} на ${b.id}`),
      );
      const clipped = slots.flatMap((slot) => {
        const { bottom, right } = slot.getBoundingClientRect();
        return [...slot.querySelectorAll('*')]
          .filter((element) => !element.closest('.visually-hidden') && !element.closest('dialog'))
          .filter((element) => {
            const box = element.getBoundingClientRect();
            return box.width > 0 && (box.bottom > bottom + 1 || box.right > right + 1);
          })
          .map((element) => `${slot.getAttribute('data-widget')}: ${element.textContent.slice(0, 30)}`);
      });
      return [...overlaps, ...clipped];
    });
    expect({ width, problems }).toEqual({ width, problems: [] });
  }
});

test('меню помещается в шапку при любой ширине окна', async ({ page }) => {
  test.skip(isPhone(page), 'Проверка верхнего меню');
  for (const width of [768, 900, 1000, 1200, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await openApp(page);
    const nav = await page.getByRole('navigation', { name: 'Разделы' }).boundingBox();
    const brand = await page.getByRole('link', { name: /Орбита, на экран/ }).boundingBox();
    const settings = await page.getByRole('link', { name: 'Настройки' }).boundingBox();
    if (!nav || !brand || !settings) throw new Error('Шапка не видна');
    expect(nav.x, `ширина ${width}`).toBeGreaterThan(brand.x + brand.width);
    expect(nav.x + nav.width, `ширина ${width}`).toBeLessThan(settings.x);
  }
});

test('доступность: разметка, имена и контраст по axe', async ({ page }) => {
  test.slow();
  for (const { path } of sections) {
    await openApp(page, path);
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect({ path, violations: violations.map(({ id, nodes }) => [id, nodes[0]?.html]) }).toEqual({ path, violations: [] });
  }
});

test('с клавиатуры: ссылка к содержанию, фокус остаётся в окне и возвращается', async ({ page }) => {
  await openApp(page);
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'К содержанию' })).toBeFocused();

  const button = page.getByRole('button', { name: 'Выбрать виджеты' });
  await button.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  for (let step = 0; step < 3; step++) await page.keyboard.press('Tab');
  expect(await dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(button).toBeFocused();
});

test('зоны касания на телефоне не меньше 44px', async ({ page }) => {
  test.skip(!isPhone(page), 'Проверка телефона');
  await openApp(page);
  const small = await page.locator('nav a, nav button, main button').evaluateAll((elements) =>
    elements.flatMap((element) => {
      const { width, height } = element.getBoundingClientRect();
      const after = getComputedStyle(element, '::after');
      const area = [Math.max(width, parseFloat(after.width) || 0), Math.max(height, parseFloat(after.height) || 0)];
      return area.some((side) => side < 44) ? [`${element.textContent || element.getAttribute('aria-label')}: ${area.join('×')}`] : [];
    }),
  );
  expect(small).toEqual([]);
});

test('уменьшенная прозрачность убирает размытие, уменьшенное движение отключает анимацию', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const client = await page.context().newCDPSession(page);
  await client.send('Emulation.setEmulatedMedia', {
    features: [
      { name: 'prefers-reduced-transparency', value: 'reduce' },
      { name: 'prefers-reduced-motion', value: 'reduce' },
    ],
  });
  await openApp(page);
  const nav = page.getByRole('navigation', { name: 'Разделы' });
  expect(await nav.evaluate((element) => getComputedStyle(element).backdropFilter)).toBe('none');
  expect(await nav.locator('a').first().evaluate((element) => getComputedStyle(element).transitionDuration)).toMatch(/^(1e-05s|0\.00001s)/);
});
