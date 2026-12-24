import type { Locator, Page } from '@playwright/test';
import { toIsoDate } from '../src/lib/date.ts';
import { campusWeek } from '../src/test/externalFixture.ts';
import { expect, expectNoSideScroll, goTo, isPhone, openApp, reloadOffline, seedExternalEvents, test } from './helpers.ts';

const order = (page: Page) =>
  page.locator('main [data-widget]').evaluateAll((slots) => slots.map((slot) => slot.getAttribute('data-widget')));
const slot = (page: Page, id: string) => page.locator(`main [data-widget="${id}"]`);
const status = (page: Page) => page.locator('main p[role="status"]');

const gridWidgetSizes = [
  ...['today-date', 'today-plan', 'campus-next', 'projects-stats', 'contests-next'].map((id) => ({ id, sizes: ['S', 'M', 'L', 'XL'] as const })),
  ...['today-top3', 'today-inbox', 'campus-tasks', 'goals-habits', 'goals-year', 'launcher-quick', 'notes-recent'].map((id) => ({ id, sizes: ['S', 'M', 'L'] as const })),
  { id: 'campus-lesson', sizes: ['S'] as const },
  { id: 'campus-schedule', sizes: ['M', 'L', 'XL'] as const },
];

/** Текст и кнопки за краем карточки. Прокрутка и `FitList`, который прячет строку целиком, не в счёт. */
const spilled = (page: Page) =>
  page.evaluate(() => {
    const card = document.querySelector('main > section');
    if (!card) return ['нет карточки'];
    const outer = card.getBoundingClientRect();
    const isKept = (element: Element): boolean => {
      for (let parent = element.parentElement; parent && parent !== card.parentElement; parent = parent.parentElement) {
        if (getComputedStyle(parent).overflowY !== 'visible') return true;
      }
      return false;
    };
    return [...card.querySelectorAll('button, a, p, h1, h2, strong, time, input')].flatMap((element) => {
      const { right, bottom, width, height } = element.getBoundingClientRect();
      const isSeen = width > 1 && height > 1 && getComputedStyle(element).visibility !== 'hidden';
      const isOut = right > outer.right + 1 || bottom > outer.bottom + 1;
      return isSeen && isOut && !isKept(element) ? [`${element.tagName} ${element.textContent?.slice(0, 30)}`] : [];
    });
  });

async function startEditing(page: Page) {
  await page.getByRole('button', { name: 'Изменить экран' }).click();
  await expect(page.getByRole('region', { name: 'Правка экрана' })).toBeVisible();
}

async function center(target: Locator) {
  const box = await target.boundingBox();
  if (!box) throw new Error('Элемент не виден');
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Насколько далеко от центра кольца заходит текст: 1 это внутренний край дуги. */
const ringFill = (page: Page) =>
  page.getByRole('progressbar', { name: 'Сколько дня прошло' }).evaluate((ring) => {
    const box = ring.getBoundingClientRect();
    if (box.width === 0) return null;
    const [x, y, inner] = [box.x + box.width / 2, box.y + box.height / 2, (box.width / 2) * 0.86];
    const corners = [...ring.querySelectorAll('time, time + span')].flatMap((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      const text = range.getBoundingClientRect();
      if (text.width === 0) return [];
      return [text.left, text.right].flatMap((left) => [text.top, text.bottom].map((top) => Math.hypot(left - x, top - y)));
    });
    return Math.max(...corners) / inner;
  });

/** Сетка без наложений и дыр. */
async function expectTidyGrid(page: Page) {
  await page.waitForTimeout(350);
  const problems = await page.locator('main [data-widget]').evaluateAll((slots) => {
    const boxes = slots.map((element) => element.getBoundingClientRect());
    const overlaps = boxes.filter((a, index) =>
      boxes.some(
        (b, other) =>
          other > index && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1,
      ),
    ).length;
    const grid = slots[0]?.parentElement;
    if (!grid) return { overlaps, uncovered: -1 };
    const gap = parseFloat(getComputedStyle(grid).rowGap);
    const whole = (grid.clientWidth + gap) * (grid.clientHeight + gap);
    const covered = boxes.reduce((sum, box) => sum + (box.width + gap) * (box.height + gap), 0);
    return { overlaps, uncovered: Math.round((1 - covered / whole) * 1000) };
  });
  expect(problems.overlaps).toBe(0);
  // Тысячные доли: дробные пиксели округляются.
  expect(Math.abs(problems.uncovered)).toBeLessThanOrEqual(3);
}

test('перенос мышью или пальцем сохраняется, Escape отменяет', async ({ page }) => {
  await openApp(page);
  const before = await order(page);
  await startEditing(page);

  const grip = slot(page, 'today-top3').locator('[data-grip]');
  await grip.scrollIntoViewIfNeeded();
  const from = await center(grip);
  /** Карточка уже переехала в первую ячейку, хотя её ещё держат. */
  const reachedFirstCell = () =>
    expect.poll(() => slot(page, 'today-top3').evaluate((element) => element.style.gridArea)).toMatch(/^1 \/ 1 \//);
  const to = await center(slot(page, 'today-date'));

  if (isPhone(page)) {
    // Настоящие касания: у мыши и пальца разные правила прокрутки.
    const client = await page.context().newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', point?: { x: number; y: number }) =>
      client.send('Input.dispatchTouchEvent', { type, touchPoints: point ? [point] : [] });
    await touch('touchStart', from);
    for (let step = 1; step <= 8; step++) {
      await touch('touchMove', { x: from.x + ((to.x - from.x) * step) / 8, y: from.y + ((to.y - from.y) * step) / 8 });
      await page.waitForTimeout(30);
    }
    await reachedFirstCell();
    await touch('touchEnd');
  } else {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await reachedFirstCell();
    await page.keyboard.press('Escape');
    await page.mouse.up();
    expect(await order(page)).toEqual(before);
    // Карточка ещё летит на своё место: пока она в пути, под курсором пусто.
    await expect
      .poll(() => slot(page, 'today-top3').evaluate((element) => element.getAnimations({ subtree: true }).length))
      .toBe(0);

    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await reachedFirstCell();
    await page.mouse.up();
  }

  const expected = ['today-top3', 'today-date', ...before.slice(2)];
  await expect.poll(() => order(page)).toEqual(expected);
  await expectTidyGrid(page);

  await page.getByRole('button', { name: 'Готово' }).click();
  await page.reload();
  await expect(slot(page, 'today-date')).toBeVisible();
  expect(await order(page)).toEqual(expected);
});

test('всё доступно с клавиатуры: место, размер, скрытие, возврат', async ({ page }) => {
  await openApp(page);
  const before = await order(page);
  await page.getByRole('button', { name: 'Изменить экран' }).focus();
  await page.keyboard.press('Enter');

  const grip = page.getByRole('button', { name: /Переместить «Топ-3»/ });
  await grip.focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await order(page)).indexOf('today-top3')).toBe(2);
  await expect(grip).toBeFocused();
  await expect(status(page)).toHaveText(`Топ-3: место 3 из ${before.length}`);
  await page.keyboard.press('ArrowLeft');
  await expect.poll(() => order(page)).toEqual(before);
  await expect(grip).toBeFocused();

  await page.getByRole('button', { name: /Размер «Топ-3»/ }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitemcheckbox', { name: 'Маленький' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(slot(page, 'today-top3')).toHaveAttribute('data-size', 'L');
  await expectTidyGrid(page);

  await page.getByRole('button', { name: 'Скрыть «Топ-3»' }).focus();
  await page.keyboard.press('Enter');
  await expect(slot(page, 'today-top3')).toHaveCount(0);
  expect(await page.evaluate(() => document.activeElement?.hasAttribute('data-grip'))).toBe(true);
  await expectTidyGrid(page);

  await page.reload();
  await expect(slot(page, 'today-date')).toBeVisible();
  await expect(slot(page, 'today-top3')).toHaveCount(0);

  await startEditing(page);
  await page.getByRole('button', { name: 'Добавить' }).click();
  await page.getByRole('menuitem', { name: 'Топ-3' }).click();
  await expect(slot(page, 'today-top3')).toHaveAttribute('data-size', 'L');
  expect(await order(page)).toEqual(before);
});

test('быстрые нажатия подряд складываются и переживают перезагрузку', async ({ page }) => {
  await openApp(page);
  const before = await order(page);
  await startEditing(page);
  // Три шага и скрытие, не дожидаясь перерисовки: так бывает, когда стрелку держат нажатой.
  await page.evaluate(() => {
    const top3 = document.querySelector('[data-widget="today-top3"]');
    const grip = top3?.querySelector('[data-grip]');
    for (let press = 0; press < 3; press++) {
      grip?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    }
    document.querySelector<HTMLElement>('button[aria-label="Скрыть «Заметки»"]')?.click();
  });
  const expected = before.filter((id) => id !== 'today-top3' && id !== 'notes-recent');
  expected.splice(4, 0, 'today-top3');
  await expect.poll(() => order(page)).toEqual(expected);
  await page.reload();
  await expect(slot(page, 'today-date')).toBeVisible();
  expect(await order(page)).toEqual(expected);
});

test('сброс возвращает исходный вид, и его можно отменить', async ({ page }) => {
  await openApp(page);
  const before = await order(page);
  await startEditing(page);
  await expect(page.getByRole('button', { name: 'Сбросить' })).toBeDisabled();
  await page.getByRole('button', { name: 'Скрыть «Кампус»' }).click();
  await expect(slot(page, 'campus-next')).toHaveCount(0);

  await page.getByRole('button', { name: 'Сбросить' }).click();
  await expect.poll(() => order(page)).toEqual(before);
  await page.getByRole('button', { name: 'Отменить' }).click();
  await expect(slot(page, 'campus-next')).toHaveCount(0);
});

test('раскладки ПК и телефона независимы', async ({ page }) => {
  const own = page.viewportSize() ?? { width: 1440, height: 900 };
  const other = isPhone(page) ? { width: 1280, height: 900 } : { width: 700, height: 900 };
  await openApp(page);
  await startEditing(page);
  await page.getByRole('button', { name: 'Скрыть «Заметки»' }).click();
  await expect(slot(page, 'notes-recent')).toHaveCount(0);

  await page.setViewportSize(other);
  await expect(slot(page, 'notes-recent')).toBeAttached();
  await expect(page.getByRole('region', { name: 'Правка экрана' })).toHaveCount(0);
  await page.setViewportSize(own);
  await expect(slot(page, 'today-date')).toBeVisible();
  await expect(slot(page, 'notes-recent')).toHaveCount(0);
});

test('из настроек открывается правка, после «Готово» обновление страницы её не возвращает', async ({ page }) => {
  await openApp(page, '/settings');
  await page.getByRole('button', { name: 'Изменить экран' }).click();
  const bar = page.getByRole('region', { name: 'Правка экрана' });
  await expect(bar).toBeVisible();
  await expect(page).toHaveURL('/today');
  await bar.getByRole('button', { name: 'Готово' }).click();
  await page.reload();
  await expect(slot(page, 'today-date')).toBeVisible();
  await expect(bar).toHaveCount(0);
});

test('каждый виджет в каждом размере помещается в свою карточку', async ({ page }) => {
  test.slow();
  await openApp(page);
  await seedExternalEvents(page, campusWeek(toIsoDate(new Date())));
  await expect(slot(page, 'today-date')).toBeVisible();
  await startEditing(page);
  const titles = ['Маленький', 'Средний', 'Большой', 'Огромный'];
  for (const title of titles) {
    for (const button of await page.getByRole('button', { name: /^Размер «/ }).all()) {
      await button.click();
      const option = page.getByRole('menuitemcheckbox', { name: title });
      if ((await option.count()) > 0) await option.click();
      else await page.keyboard.press('Escape');
      await expect(page.getByRole('menu')).toHaveCount(0);
    }
    await expectTidyGrid(page);
    await expectNoSideScroll(page);
    const clipped = await page.locator('main [data-widget]').evaluateAll((slots) =>
      slots.flatMap((element) => {
        const content = element.querySelector('section');
        const inside = content?.getBoundingClientRect();
        if (!content || !inside) return [];
        const hidden = (node: Element) => {
          for (let box = node.parentElement; box && box !== content; box = box.parentElement) {
            if (getComputedStyle(box).overflowY !== 'visible') return true;
          }
          return false;
        };
        return [...content.querySelectorAll('*')]
          .filter((node) => !node.closest('.visually-hidden') && !hidden(node))
          .filter((node) => {
            const box = node.getBoundingClientRect();
            return box.width > 0 && (box.bottom > inside.bottom + 1 || box.right > inside.right + 1);
          })
          .map((node) => `${element.getAttribute('data-widget')}: ${node.textContent.slice(0, 30)}`);
      }),
    );
    expect({ title, clipped }).toEqual({ title, clipped: [] });
  }
});

test('время в кольце не прижимается к дуге ни в одном размере', async ({ page }) => {
  // 30 декабря, 20:08 в Алматы: самые широкие цифры шрифта и в дате, и во времени.
  await page.clock.setFixedTime(new Date('2026-12-30T15:08:00Z'));
  await openApp(page);
  expect(await ringFill(page)).toBeLessThan(0.88);
  for (const [size, width, height] of [
    ['S', 420, 180],
    ['M', 330, 240],
    ['M', 460, 300],
    ['L', 460, 460],
    ['L', 362, 364],
    ['XL', 900, 420],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto(`/widget/today-date?size=${size}`);
    await expect(page.locator('main h1')).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    expect(await ringFill(page), `${size} ${width}x${height}`).toBeLessThan(0.88);
    const gap = await page.locator('main').evaluate((main) => {
      const date = main.querySelector('h1')?.getBoundingClientRect();
      const ring = main.querySelector('[role="progressbar"]')?.getBoundingClientRect();
      return date && ring ? ring.left - date.right : 0;
    });
    expect(gap, `дата и кольцо, ${size} ${width}x${height}`).toBeGreaterThan(8);
  }
});

test.describe('отдельный виджет', () => {
  test('показывает только себя, в цвете темы, без кода оболочки', async ({ page }) => {
    await openApp(page, '/settings');
    await page.getByText('Красная', { exact: true }).click();
    await expect(page.getByRole('radio', { name: 'Красная' })).toBeChecked();
    const accent = await page.evaluate(() => document.documentElement.style.getPropertyValue('--vivid'));
    await page.waitForTimeout(300);

    const scripts: string[] = [];
    page.on('request', (request) => scripts.push(request.url()));
    await page.goto('/widget/today-top3?size=S');
    await expect(page.getByRole('heading', { name: 'Топ-3' })).toBeVisible();
    await expect(page).toHaveTitle('Топ-3');
    await expect(page.getByRole('navigation')).toHaveCount(0);
    await expect(page.locator('section')).toHaveCount(1);
    await expect(page.locator('main')).toHaveAttribute('data-size', 'S');
    expect(await page.evaluate(() => document.documentElement.style.getPropertyValue('--vivid'))).toBe(accent);
    await page.waitForTimeout(1_800);
    expect(scripts.filter((url) => /Shell|Page-|DateWidget|NotesWidget|\/start-[^/]*\.js.*App/.test(url))).toEqual([]);
  });

  test('заполняет окно любого размера', async ({ page }) => {
    await openApp(page);
    await seedExternalEvents(page, campusWeek(toIsoDate(new Date())));
    for (const id of ['today-date', 'campus-next', 'launcher-quick', 'today-top3']) {
      for (const [size, width, height] of [
        ['S', 220, 180],
        ['M', 360, 270],
        ['L', 420, 460],
        ['XL', 900, 420],
      ] as const) {
        await page.setViewportSize({ width, height });
        await page.goto(`/widget/${id}?size=${size}`);
        const card = page.locator('main > section');
        await expect(card).toBeVisible();
        expect(await card.boundingBox(), `${id} ${size}`).toEqual({ x: 0, y: 0, width, height });
        expect(await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight])).toEqual([width, height]);
      }
    }
  });

  test('на самой маленькой клетке рабочего стола ничего не обрезается', async ({ page }) => {
    test.setTimeout(120_000);
    await openApp(page);
    await seedExternalEvents(page, campusWeek(toIsoDate(new Date())));
    // Наименьшая клетка 112×90 из electron/widgets/grid.ts, а на 1366×768 при 175% ряд ещё ниже, 80.
    const least = { S: [2, 2], M: [3, 3], L: [4, 4], XL: [6, 4] } as const;
    for (const row of [90, 80]) {
      for (const { id, sizes } of gridWidgetSizes) {
        for (const size of sizes) {
          const [cols, rows] = least[size];
          await page.setViewportSize({ width: cols * 126 - 14, height: rows * (row + 14) - 14 });
          await page.goto(`/widget/${id}?size=${size}`);
          await expect(page.locator('main > section')).toBeVisible();
          await page.waitForTimeout(60);
          expect(await spilled(page), `${id} ${size}, ряд ${row}`).toEqual([]);
        }
      }
    }
  });

  test('прозрачное окно не закрашивает обои', async ({ page }) => {
    await page.goto('/widget/today-date?size=M&transparent=1&opacity=70');
    await expect(page.locator('main > section')).toBeVisible();
    const colors = await page.evaluate(() =>
      [document.documentElement, document.body].map((element) => getComputedStyle(element).backgroundColor),
    );
    expect(colors).toEqual(['rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0)']);
    expect(await page.locator('main').evaluate((element) => getComputedStyle(element).backgroundColor)).toMatch(/0\.7/);
    await expect(page.getByRole('button', { name: 'Изменить экран' })).toHaveCount(0);
  });

  test('живые данные: правка в приложении сразу видна в окне виджета', async ({ page, context }) => {
    await openApp(page, '/settings');
    const widget = await context.newPage();
    await widget.goto('/widget/today-top3');
    await expect(widget.getByRole('heading', { name: 'Топ-3' })).toBeVisible();
    await page.getByText('Оранжевая', { exact: true }).click();
    const read = () => document.documentElement.style.getPropertyValue('--vivid');
    const accent = await page.evaluate(read);
    await expect.poll(() => widget.evaluate(read)).toBe(accent);
  });

  test('незнакомый виджет объясняет, что делать, и всё работает без сети', async ({ page }) => {
    await openApp(page);
    await reloadOffline(page);
    await page.goto('/widget/net-takogo?size=S');
    await expect(page.getByText('Такого виджета нет')).toBeVisible();
    await page.goto('/widget/campus-next');
    await expect(page.getByRole('heading', { name: 'Кампус' })).toBeVisible();
  });
});

test('виджет кампуса показывает ближайшее по порядку и только своим размером', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-22T19:00:00Z')); // 23 декабря, 00:00 в Алматы
  await openApp(page);
  await seedExternalEvents(page, campusWeek('2026-12-23'));
  await page.setViewportSize({ width: 400, height: 640 });
  await page.goto('/widget/campus-next?size=L');
  const rows = page.locator('main li');
  await expect(rows).toHaveCount(7);
  await expect(rows.first()).toContainText('09:00');
  await expect(rows.first()).toContainText('Сегодня');
  await expect(rows.nth(1)).toContainText('Ғарыш тарихы');
  await expect(rows.nth(2)).toContainText('Завтра');
  await page.goto('/widget/campus-next?size=S');
  await expect(rows).toHaveCount(1);
});

test('правка экрана: доступность по axe', async ({ page }) => {
  const { default: AxeBuilder } = await import('@axe-core/playwright');
  await openApp(page);
  await startEditing(page);
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map(({ id, nodes }) => [id, nodes[0]?.html])).toEqual([]);
  await goTo(page, 'Неделя');
});
