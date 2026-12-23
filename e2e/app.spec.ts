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

test('фон с обоями предлагается только на ПК', async ({ page }) => {
  await openApp(page, '/settings');
  await expect(page.getByRole('radiogroup', { name: 'Палитра' })).toBeVisible();
  await expect(page.getByText('Фон окна')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Фон окна/ })).toHaveCount(0);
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

test('быстрый выбор и мгновенная перезагрузка: побеждает последний цвет', async ({ page }) => {
  test.slow();
  await openApp(page, '/settings');
  const shown = () => page.evaluate(() => document.documentElement.style.getPropertyValue('--vivid'));
  const pick = (names: string[]) =>
    page.evaluate((titles) => {
      const labels = [...document.querySelectorAll<HTMLElement>('[role="radiogroup"] label')];
      for (const title of titles) labels.find((label) => label.textContent.trim() === title)?.click();
      const color = document.documentElement.style.getPropertyValue('--vivid');
      location.reload();
      return color;
    }, names);
  for (const [first, last] of [
    ['Красная', 'Графит'],
    ['Жёлтая', 'Розовая'],
    ['Графит', 'Красная'],
    ['Сине-голубая', 'Оранжевая'],
    ['Розовая', 'Жёлтая'],
    ['Оранжевая', 'Фиолетовая'],
  ] as const) {
    const loaded = page.waitForEvent('load');
    const chosen = await pick([first, last]);
    await loaded;
    // На экране, в кеше и в базе одно и то же, и позднее чтение базы ничего не возвращает назад.
    await expect(page.getByRole('radio', { name: last })).toBeChecked();
    await page.waitForTimeout(400);
    expect(await shown(), `${first}, затем ${last}`).toBe(chosen);
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await expect(page.getByRole('radio', { name: last })).toBeChecked();
    expect(await shown(), `из базы: ${last}`).toBe(chosen);
  }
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

test('после первой загрузки всё открывается без сети', async ({ page }) => {
  await openApp(page);
  await reloadOffline(page);
  for (const { path, title } of sections) {
    await page.goto(path);
    await expect(page).toHaveTitle(`${title} · Орбита`);
    await expect(page.locator('main h1')).toBeVisible();
  }
  const fonts = await page.evaluate(async () => {
    // Русская, латинская и казахская буквы лежат в разных файлах шрифта.
    const loaded = await Promise.all(['Д', 'a', 'Қ'].map((char) => document.fonts.load('500 16px Commissioner', char)));
    return loaded.map((faces) => faces.some((face) => face.status === 'loaded'));
  });
  expect(fonts).toEqual([true, true, true]);
});

test('карточки не накладываются и не обрезают содержимое', async ({ page }) => {
  const widths = isPhone(page) ? [360, 390, 430] : [768, 900, 1100, 1280, 1440, 1920];
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    await openApp(page);
    await expectNoSideScroll(page);
    const problems = await page.locator('main [data-widget]').evaluateAll((slots) => {
      // Список, который прокручивается или сам прячет лишние строки, ничего не обрезает по ошибке.
      const scrollsInside = (element: Element, slot: Element) => {
        for (let box = element.parentElement; box && box !== slot; box = box.parentElement) {
          if (getComputedStyle(box).overflowY !== 'visible') return true;
        }
        return false;
      };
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
          .filter((element) => !element.closest('.visually-hidden') && !scrollsInside(element, slot))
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

test('меню помещается в шапку при любой ширине окна и стоит по центру', async ({ page }) => {
  test.skip(isPhone(page), 'Проверка верхнего меню');
  await openApp(page);
  for (const width of [800, 900, 1000, 1100, 1200, 1340, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    for (const title of ['Конкурсы', 'Сегодня'] as const) {
      await goTo(page, title);
      const nav = await page.getByRole('navigation', { name: 'Разделы' }).boundingBox();
      const brand = await page.getByRole('link', { name: /Орбита, на экран/ }).boundingBox();
      const settings = await page.getByRole('link', { name: 'Настройки' }).boundingBox();
      if (!nav || !brand || !settings) throw new Error('Шапка не видна');
      expect(nav.x, `ширина ${width}`).toBeGreaterThan(brand.x + brand.width);
      expect(nav.x + nav.width, `ширина ${width}`).toBeLessThan(settings.x);
      expect(Math.abs(nav.x + nav.width / 2 - width / 2), `центр при ${width}`).toBeLessThanOrEqual(8);
    }
    await expectNoSideScroll(page);
  }
});

test('прокрученное содержимое уходит под шапку, а не спорит с ней', async ({ page }) => {
  test.skip(isPhone(page), 'На телефоне верхней шапки нет');
  await openApp(page);
  const veil = () => page.locator('header').first().evaluate((header) => getComputedStyle(header, '::before').opacity);
  expect(await veil()).toBe('0');
  await page.mouse.move(700, 500);
  await page.mouse.wheel(0, 165);
  await expect.poll(veil).toBe('1');
  // Под названием светлая часть большой даты: вырезаем текст шапки и меряем, что осталось под ним.
  const brand = await page.getByRole('link', { name: /Орбита, на экран/ }).boundingBox();
  if (!brand) throw new Error('Название не видно');
  await page.addStyleTag({ content: 'header a * { visibility: hidden }' });
  const shot = (await page.screenshot({ clip: brand })).toString('base64');
  const brightest = await page.evaluate(async (data) => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(data), (char) => char.charCodeAt(0))]));
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
    canvas?.drawImage(bitmap, 0, 0);
    const pixels = canvas?.getImageData(0, 0, bitmap.width, bitmap.height).data ?? [];
    return Math.max(...pixels.filter((_, index) => index % 4 !== 3));
  }, shot);
  expect(brightest).toBeLessThan(90);
});

test('активный пункт меню читается с первого кадра, а не когда доедет метка', async ({ page }) => {
  test.skip(isPhone(page), 'Метка есть только в верхнем меню');
  await openApp(page, '/launcher');
  // Сразу после перехода метка ещё едет, а новый пункт уже светлый с тёмным текстом.
  const looks = await page.evaluate(async () => {
    const read = () => {
      const link = document.querySelector('nav a[aria-current="page"]');
      const { color, backgroundImage } = getComputedStyle(link ?? document.body);
      return { name: link?.textContent, color, light: backgroundImage.includes('gradient') };
    };
    const before = read();
    document.querySelector<HTMLElement>('nav a[href="/week"]')?.click();
    while (read().name === before.name) await new Promise(requestAnimationFrame);
    return [before, read()];
  });
  expect(looks[1]).toEqual({ name: 'Неделя', color: looks[0]?.color, light: true });
});

test('доступность: разметка, имена и контраст по axe', async ({ page }) => {
  test.slow();
  for (const { path } of sections) {
    await openApp(page, path);
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect({ path, violations: violations.map(({ id, nodes }) => [id, nodes[0]?.html]) }).toEqual({ path, violations: [] });
  }
});

test('с клавиатуры: ссылка к содержанию', async ({ page }) => {
  await openApp(page);
  await page.keyboard.press('Tab');
  const link = page.getByRole('link', { name: 'К содержанию' });
  await expect(link).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('main')).toBeFocused();
});

test('окно держит фокус внутри и возвращает его кнопке', async ({ page }) => {
  test.skip(!isPhone(page), 'Окно «Ещё» есть только на телефоне');
  await openApp(page);
  const button = page.getByRole('button', { name: 'Ещё' });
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
  expect(await nav.locator('a').first().evaluate((element) => getComputedStyle(element).transitionProperty)).toBe('none');
});

test('подписи не обрезаются на узком экране', async ({ page }) => {
  await page.setViewportSize(isPhone(page) ? { width: 360, height: 780 } : { width: 800, height: 700 });
  for (const { path } of sections) {
    await openApp(page, path);
    const cut = await page.locator('h1, h2, h3, nav a, button, label').evaluateAll((elements) =>
      elements
        // Кнопка-значок шире своей картинки намеренно: у неё увеличена зона касания.
        .filter((element) => element.textContent && !element.closest('.visually-hidden'))
        .filter((element) => element.getBoundingClientRect().width > 1)
        .filter((element) => element.scrollWidth > element.clientWidth + 1)
        .map((element) => element.textContent),
    );
    expect({ path, cut }).toEqual({ path, cut: [] });
  }
});
