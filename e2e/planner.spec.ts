import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import type { ExternalEventInput } from '../src/data/schema.ts';
import { campusWeek } from '../src/test/externalFixture.ts';
import { expect, expectNoSideScroll, goTo, isPhone, openApp, reloadOffline, seedExternalEvents, test } from './helpers.ts';

/** Среда, 23 декабря 2026, 09:20 в Алматы. Часы идут, поэтому таймеры приложения живые. */
const start = new Date('2026-12-23T04:20:00Z');

test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: start });
});

const slot = (page: Page, id: string) => page.locator(`main [data-widget="${id}"]`);
const dialog = (page: Page) => page.getByRole('dialog');
/** Карточка в сетке по началу её имени для диктора. */
const block = (page: Page, name: RegExp) => page.locator('[data-item]').filter({ visible: true }).and(page.getByRole('button', { name }));
const day = (page: Page, name: string) => page.getByRole('group', { name, exact: true });

/** Окно остаётся открытым для следующего дела, закрывает его «Готово». */
async function finish(page: Page) {
  await dialog(page).getByRole('button', { name: 'Готово' }).click();
  await expect(dialog(page)).toHaveCount(0);
}

async function quickAdd(page: Page, text: string) {
  await page.getByRole('button', { name: /^Добавить/ }).first().click();
  await dialog(page).getByLabel('Что сделать').fill(text);
  await dialog(page).getByRole('button', { name: 'Добавить' }).click();
  await finish(page);
}

async function center(target: Locator) {
  const box = await target.boundingBox();
  if (!box) throw new Error('Элемент не виден');
  return { x: box.x + box.width / 2, y: box.y + box.height / 2, ...{ width: box.width, height: box.height } };
}

/** Перенос мышью на ПК и настоящими касаниями на телефоне. `hold`: сколько палец ждёт перед движением. */
async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }, hold = 450) {
  if (!isPhone(page)) {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await page.mouse.up();
    return;
  }
  const client = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', point?: { x: number; y: number }) =>
    client.send('Input.dispatchTouchEvent', { type, touchPoints: point ? [{ x: point.x, y: point.y }] : [] });
  await touch('touchStart', from);
  await page.waitForTimeout(hold);
  for (let step = 1; step <= 8; step++) {
    await touch('touchMove', { x: from.x + ((to.x - from.x) * step) / 8, y: from.y + ((to.y - from.y) * step) / 8 });
    await page.waitForTimeout(25);
  }
  await touch('touchEnd');
}

/** Высота часа в сетке. */
const hourHeight = (page: Page) => page.locator('[data-day]').first().evaluate((column) => column.getBoundingClientRect().height / 24);

const expectAccessible = async (page: Page) => {
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map(({ id, nodes }) => [id, nodes[0]?.html])).toEqual([]);
};

const event = (externalId: string, fields: Partial<ExternalEventInput>): ExternalEventInput => ({
  externalId,
  kind: 'lecture',
  title: externalId,
  date: '2026-12-23',
  ...fields,
});

test.describe('строка обычными словами', () => {
  test('показывает результат до сохранения и раскладывает по местам', async ({ page }) => {
    await openApp(page, '/week');
    await page.getByRole('button', { name: 'Добавить', exact: true }).click();
    const field = dialog(page).getByLabel('Что сделать');
    await expect(field).toBeFocused();
    await field.fill('стоматолог вт 16:00');
    await expect(dialog(page)).toContainText('вт, 29 декабря, 16:00–17:00');
    await field.fill('зал каждый пн ср пт 7:00');
    await expect(dialog(page)).toContainText('пт, 25 декабря, 07:00–08:00, каждую неделю: пн, ср, пт');
    await field.fill('купить цветы');
    await expect(dialog(page)).toContainText('Сегодня');
    await field.fill('купить цветы без даты');
    await expect(dialog(page)).toContainText('Без даты, останется в мыслях');
    await field.fill('созвон 25:00');
    await expect(dialog(page)).toContainText('Такого времени нет: 25:00');
    await expect(dialog(page).getByRole('button', { name: 'Добавить' })).toBeDisabled();
    await field.press('Enter');
    await expect(dialog(page)).toBeVisible();

    await field.fill('стоматолог вт 16:00');
    await field.press('Enter');
    await finish(page);
    await quickAdd(page, 'зал каждый пн ср пт 7:00');
    await quickAdd(page, 'купить цветы без даты');

    await page.getByRole('button', { name: 'Следующая неделя' }).click();
    if (isPhone(page)) await page.getByRole('button', { name: 'понедельник, 28 декабря', exact: true }).click();
    await expect(day(page, 'вторник, 29 декабря').getByRole('button', { name: /^стоматолог, 16:00–17:00/ })).toBeAttached();
    await expect(day(page, 'понедельник, 28 декабря').getByRole('button', { name: /^зал, 07:00–08:00/ })).toBeAttached();
    await expect(day(page, 'среда, 30 декабря').getByRole('button', { name: /^зал/ })).toBeAttached();

    await goTo(page, 'Сегодня');
    await expect(slot(page, 'today-inbox')).toContainText('купить цветы');
    await expect(slot(page, 'today-inbox')).not.toContainText('без даты');
    await page.reload();
    await expect(slot(page, 'today-inbox')).toContainText('купить цветы');
  });

  test('несколько дел подряд: окно не закрывается, лишнее отменяется, «Готово» закрывает', async ({ page }) => {
    await openApp(page);
    const plan = slot(page, 'today-plan');
    await plan.getByRole('button', { name: 'Новое дело' }).click();
    const field = dialog(page).getByLabel('Что сделать');
    const list = dialog(page).getByRole('list', { name: 'Добавлено' });
    await expect(field).toBeFocused();
    await expect(dialog(page).getByRole('button', { name: 'Готово' })).toHaveCount(0);
    // Печатаем без мыши: поле очищается, фокус остаётся.
    for (const text of ['Купить хлеб', 'Врач 18:00']) {
      await page.keyboard.type(text);
      await page.keyboard.press('Enter');
      await expect(field).toHaveValue('');
      await expect(field).toBeFocused();
    }
    await field.fill('Лишнее');
    await dialog(page).getByRole('button', { name: 'Добавить' }).click();
    await expect(field).toBeFocused();
    await expect(list.getByRole('listitem')).toHaveCount(3);
    await expect(list.getByRole('listitem').first()).toContainText('Лишнее');
    await expectAccessible(page);
    await page.screenshot({ path: `test-results/add-many-${isPhone(page) ? 'phone' : 'pc'}.png` });
    await list.getByRole('button', { name: 'Отменить: Лишнее' }).click();
    await expect(list.getByRole('listitem')).toHaveCount(2);
    await expect(field).toBeFocused();
    // Полная форма возвращает к начатому списку.
    await field.fill('Отчёт завтра');
    await dialog(page).getByRole('button', { name: 'Подробнее' }).click();
    await dialog(page).getByRole('button', { name: 'Сохранить' }).click();
    await expect(list.getByRole('listitem')).toHaveCount(2);
    await finish(page);
    await expect(plan).toContainText('Купить хлеб');
    await expect(plan).toContainText('Врач');
    await expect(plan).not.toContainText('Лишнее');
  });

  test('из строки можно перейти к полной форме', async ({ page }) => {
    await openApp(page, '/week');
    await page.getByRole('button', { name: 'Добавить', exact: true }).click();
    await dialog(page).getByLabel('Что сделать').fill('врач чт 10:00-11:30');
    await dialog(page).getByRole('button', { name: 'Подробнее' }).click();
    await expect(dialog(page).getByLabel('Название')).toHaveValue('врач');
    await expect(dialog(page).getByLabel('Дата')).toHaveValue('2026-12-24');
    await expect(dialog(page).getByLabel('Начало')).toHaveValue('10:00');
    await expect(dialog(page).getByLabel('Конец')).toHaveValue('11:30');
    await dialog(page).getByLabel('Конец').fill('09:00');
    await dialog(page).getByRole('button', { name: 'Сохранить' }).click();
    await expect(dialog(page)).toContainText('Конец раньше начала');
    await dialog(page).getByLabel('Конец').fill('00:00');
    await dialog(page).getByRole('button', { name: 'Сохранить' }).click();
    await expect(block(page, /^врач, 10:00–24:00/)).toBeAttached();
  });

  test('без даты: из «Плана дня» на сегодня, из «Мыслей» остаётся мыслью', async ({ page }) => {
    await openApp(page);
    const [plan, inbox] = [slot(page, 'today-plan'), slot(page, 'today-inbox')];
    await plan.getByRole('button', { name: 'Новое дело' }).click();
    await dialog(page).getByLabel('Что сделать').fill('Купить хлеб');
    await expect(dialog(page)).toContainText('Сегодня');
    await page.keyboard.press('Enter');
    await finish(page);
    await expect(plan).toContainText('Купить хлеб');
    await expect(inbox).not.toContainText('Купить хлеб');

    await inbox.getByRole('button', { name: 'Записать мысль' }).click();
    await dialog(page).getByLabel('Что сделать').fill('Выучить гитару');
    await expect(dialog(page)).toContainText('Без даты, останется в мыслях');
    await page.keyboard.press('Enter');
    await finish(page);
    await expect(inbox).toContainText('Выучить гитару');
    await expect(plan).not.toContainText('Выучить гитару');

    // Подробнее: день уже стоит, очистить его можно.
    await plan.getByRole('button', { name: 'Новое дело' }).click();
    await dialog(page).getByLabel('Что сделать').fill('Разобрать шкаф');
    await dialog(page).getByRole('button', { name: 'Подробнее' }).click();
    await expect(dialog(page).getByLabel('Дата')).toHaveValue('2026-12-23');
    await dialog(page).getByLabel('Дата').fill('');
    await dialog(page).getByRole('button', { name: 'Сохранить' }).click();
    await expect(inbox).toContainText('Разобрать шкаф');
    await expect(plan).not.toContainText('Разобрать шкаф');

    // Непонятный день сегодняшним не становится.
    await plan.getByRole('button', { name: 'Новое дело' }).click();
    await dialog(page).getByLabel('Что сделать').fill('Врач пн и ср');
    await expect(dialog(page)).toContainText('Без даты');
    await expect(dialog(page)).not.toContainText('Сегодня');
  });

  test('окно открыто с вечера: после полуночи дело встаёт на новый день', async ({ page }) => {
    await page.clock.setSystemTime(new Date('2026-12-23T18:58:00Z'));
    await openApp(page);
    await slot(page, 'today-plan').getByRole('button', { name: 'Новое дело' }).click();
    await dialog(page).getByLabel('Что сделать').fill('Купить хлеб');
    await page.clock.setSystemTime(new Date('2026-12-23T19:01:00Z'));
    await page.keyboard.press('Enter');
    await finish(page);
    await openApp(page, '/week?date=2026-12-24');
    await page.getByRole('button', { name: 'Добавить', exact: true }).click();
    await dialog(page).getByLabel('Что сделать').fill('Проверка');
    await expect(dialog(page)).toContainText('Сегодня');
    await page.keyboard.press('Escape');
    await openApp(page);
    await expect(slot(page, 'today-plan')).toContainText('Купить хлеб');
    await expect(slot(page, 'today-plan')).not.toContainText('вчера');
  });

  test('«Неделя»: без даты на открытый день, из окна виджета на сегодня', async ({ page }) => {
    await openApp(page, '/week');
    await page.getByRole('button', { name: 'Следующая неделя' }).click();
    if (isPhone(page)) await page.getByRole('button', { name: 'вторник, 29 декабря', exact: true }).click();
    const opened = isPhone(page) ? 'вт, 29 декабря' : 'пн, 28 декабря';
    await page.getByRole('button', { name: 'Добавить', exact: true }).click();
    await dialog(page).getByLabel('Что сделать').fill('Купить хлеб');
    await expect(dialog(page)).toContainText(opened);
    await page.keyboard.press('Escape');
    // Вернулись в текущую неделю: снова сегодня, а не прошедший понедельник.
    await page.getByRole('button', { name: 'Прошлая неделя' }).click();
    await page.getByRole('button', { name: 'Добавить', exact: true }).click();
    await dialog(page).getByLabel('Что сделать').fill('Купить хлеб');
    await expect(dialog(page)).toContainText('Сегодня');

    // Так эту страницу открывает «+» в отдельном окне виджета на Windows.
    await openApp(page, '/week?add=quick&date=today');
    await dialog(page).getByLabel('Что сделать').fill('Позвонить маме');
    await expect(dialog(page)).toContainText('Сегодня');
    await page.keyboard.press('Enter');
    await finish(page);
    await openApp(page, '/week?add=quick');
    await dialog(page).getByLabel('Что сделать').fill('Мысль');
    await expect(dialog(page)).toContainText('Без даты');
    await openApp(page);
    await expect(slot(page, 'today-plan')).toContainText('Позвонить маме');
  });
});

test.describe('неделя', () => {
  test('нажатие на час создаёт дело, форма правит и удаляет, удаление отменяется', async ({ page }) => {
    await openApp(page, '/week');
    const column = day(page, 'среда, 23 декабря');
    const hour = await hourHeight(page);
    await column.click({ position: { x: 30, y: hour * 11 + 5 } });
    await expect(dialog(page).getByLabel('Начало')).toHaveValue('11:00');
    await dialog(page).getByLabel('Название').fill('Банк');
    await dialog(page).getByRole('button', { name: 'Сохранить' }).click();
    await block(page, /^Банк, 11:00–12:00/).click();
    await dialog(page).getByLabel('Начало').fill('13:00');
    await expect(dialog(page).getByLabel('Конец')).toHaveValue('14:00');
    await dialog(page).getByLabel('Заметка').fill('Взять паспорт');
    await dialog(page).getByRole('button', { name: 'Сохранить' }).click();
    // Окно закрывается только после записи в базу.
    await expect(dialog(page)).toHaveCount(0);
    await page.reload();
    await block(page, /^Банк, 13:00–14:00, Взять паспорт/).click();
    await dialog(page).getByRole('button', { name: 'Удалить' }).click();
    await expect(block(page, /^Банк/)).toHaveCount(0);
    await page.getByRole('button', { name: 'Вернуть' }).click();
    await expect(block(page, /^Банк/)).toHaveCount(1);
  });

  test('перенос и длина мышью или пальцем', async ({ page }) => {
    await openApp(page, '/week');
    await quickAdd(page, 'Врач сегодня 10:00-11:00');
    const hour = await hourHeight(page);
    const target = block(page, /^Врач/);
    await target.scrollIntoViewIfNeeded();

    const from = await center(target);
    const next = await center(day(page, 'четверг, 24 декабря'));
    await drag(page, from, { x: next.x, y: from.y + hour * 1.5 });
    await expect(day(page, 'четверг, 24 декабря').getByRole('button', { name: /^Врач, 11:30–12:30/ })).toBeVisible();
    await expect(dialog(page)).toHaveCount(0);

    const handle = await center(target.locator('..').locator('[data-resize]'));
    await drag(page, handle, { x: handle.x, y: handle.y + hour });
    await expect(block(page, /^Врач, 11:30–13:30/)).toBeVisible();
    await page.reload();
    await expect(day(page, 'четверг, 24 декабря').getByRole('button', { name: /^Врач, 11:30–13:30/ })).toBeAttached();
  });

  test('Escape отменяет перенос, короткое касание прокручивает, а не двигает', async ({ page }) => {
    await openApp(page, '/week');
    await quickAdd(page, 'Врач сегодня 10:00-11:00');
    const target = block(page, /^Врач/);
    await target.scrollIntoViewIfNeeded();
    const from = await center(target);
    if (isPhone(page)) {
      await drag(page, from, { x: from.x, y: from.y - 120 }, 0);
      await page.waitForTimeout(300);
    } else {
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(from.x, from.y + 120, { steps: 5 });
      await expect(page.locator('[data-ghost]')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.locator('[data-ghost]')).toHaveCount(0);
      await page.mouse.up();
    }
    await expect(dialog(page)).toHaveCount(0);
    await page.reload();
    await expect(block(page, /^Врач, 10:00–11:00/)).toBeAttached();
  });

  test('протянуть по пустому месту: новое дело нужной длины', async ({ page }) => {
    test.skip(isPhone(page), 'Палец прокручивает, на телефоне час выбирают нажатием');
    await openApp(page, '/week');
    const hour = await hourHeight(page);
    const column = day(page, 'пятница, 25 декабря');
    const box = await column.boundingBox();
    if (!box) throw new Error('Нет колонки');
    await drag(page, { x: box.x + 40, y: box.y + hour * 11 + 3 }, { x: box.x + 40, y: box.y + hour * 13.5 });
    await expect(dialog(page).getByLabel('Дата')).toHaveValue('2026-12-25');
    await expect(dialog(page).getByLabel('Начало')).toHaveValue('11:00');
    await expect(dialog(page).getByLabel('Конец')).toHaveValue('13:30');
  });

  test('перенос с клавиатуры: время, день, длина, фокус остаётся на деле', async ({ page }) => {
    await openApp(page, '/week');
    await quickAdd(page, 'Врач вс 10:00-11:00');
    if (isPhone(page)) await page.getByRole('button', { name: 'воскресенье, 27 декабря', exact: true }).click();
    const target = block(page, /^Врач/);
    await target.focus();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect(block(page, /^Врач, 10:30–11:30/)).toBeFocused();
    await page.keyboard.press('Shift+ArrowDown');
    await expect(block(page, /^Врач, 10:30–11:45/)).toBeFocused();
    // Воскресенье последнее в сетке: неделя листается вслед за делом.
    await page.keyboard.press('ArrowRight');
    await expect(day(page, 'понедельник, 28 декабря').getByRole('button', { name: /^Врач/ })).toBeFocused();
    await expect(page.locator('main [role="status"]')).toHaveText('Врач: пн, 28 декабря, 10:30–11:45');
    await page.keyboard.press('Enter');
    await expect(dialog(page).getByLabel('Дата')).toHaveValue('2026-12-28');
  });

  test('повтор: один раз отдельно, потом этот и следующие', async ({ page }) => {
    await openApp(page, '/week');
    await quickAdd(page, 'Зал каждый день 12:00');
    const on = (name: string) => day(page, name).getByRole('button', { name: /^Зал/ });
    await on('четверг, 24 декабря').focus();
    await page.keyboard.press('ArrowDown');
    await expect(dialog(page)).toContainText('Дело повторяется');
    await dialog(page).getByRole('button', { name: 'Только этот раз' }).click();
    await expect(on('четверг, 24 декабря')).toHaveAccessibleName(/12:15–13:15/);
    await expect(on('среда, 23 декабря')).toHaveAccessibleName(/12:00–13:00/);

    if (isPhone(page)) await page.getByRole('button', { name: 'пятница, 25 декабря', exact: true }).click();
    await on('суббота, 26 декабря').focus();
    await page.keyboard.press('ArrowDown');
    await dialog(page).getByRole('button', { name: 'Этот и следующие' }).click();
    await expect(on('суббота, 26 декабря')).toHaveAccessibleName(/12:15/);
    await expect(on('воскресенье, 27 декабря')).toHaveAccessibleName(/12:15/);
    await expect(on('пятница, 25 декабря')).toHaveAccessibleName(/12:00/);

    await on('воскресенье, 27 декабря').click();
    await dialog(page).getByRole('button', { name: 'Удалить' }).click();
    await expect(on('воскресенье, 27 декабря')).toHaveCount(0);
    await page.reload();
    if (isPhone(page)) await page.getByRole('button', { name: 'воскресенье, 27 декабря', exact: true }).click();
    await expect(on('суббота, 26 декабря')).toHaveAccessibleName(/12:15/);
    await expect(on('воскресенье, 27 декабря')).toHaveCount(0);
  });

  test('пары и сроки видны, не двигаются, пересечения отмечены', async ({ page }) => {
    await openApp(page, '/week');
    await seedExternalEvents(page, [
      ...campusWeek('2026-12-23'),
      event('Полночь', { kind: 'deadline', date: '2026-12-24', startTime: '23:59', endTime: '24:00', status: 'OPEN' }),
      event('Сданное', { kind: 'deadline', date: '2026-12-24', startTime: '18:00', status: 'SUBMITTED' }),
      event('Хакатон', { kind: 'other', date: '2026-12-23' }),
    ]);
    await quickAdd(page, 'Врач сегодня 14:30-15:30');

    const lecture = block(page, /^Ғарыш тарихы, 14:00–14:50/);
    await expect(lecture).toHaveAccessibleName(/пересекается: Врач/);
    await expect(block(page, /^Врач/)).toHaveAccessibleName(/пересекается: Ғарыш тарихы/);
    await expect(block(page, /^Хакатон, время не указано/)).toBeAttached();
    await expect(block(page, /^Полночь, до полуночи, Срок, не сдано/)).toBeAttached();
    await expect(block(page, /^Сданное, до 18:00, Срок, сдано/)).toBeAttached();
    const [a, b] = [await lecture.boundingBox(), await block(page, /^Врач/).boundingBox()];
    if (!a || !b) throw new Error('Карточки не видны');
    expect(a.x + a.width <= b.x || b.x + b.width <= a.x).toBe(true);

    await lecture.scrollIntoViewIfNeeded();
    const from = await center(lecture);
    await drag(page, from, { x: from.x, y: from.y + 150 });
    await page.keyboard.press('Escape');
    await lecture.focus();
    await page.keyboard.press('ArrowDown');
    await expect(page.locator('main [role="status"]')).toContainText('перенести нельзя');
    await expect(lecture).toHaveAccessibleName(/14:00–14:50/);

    await lecture.click();
    await expect(dialog(page)).toContainText('Кометов В. Г.');
    await expect(dialog(page)).toContainText('перенести нельзя');
    await expect(dialog(page).getByRole('button', { name: 'Удалить' })).toHaveCount(0);
  });
});

test.describe('сегодня', () => {
  test('топ-3: новое, из записанного, отметка, порядок мест после перезагрузки', async ({ page }) => {
    await openApp(page);
    const top3 = slot(page, 'today-top3');
    await top3.getByRole('button', { name: /^Место 2/ }).click();
    await dialog(page).getByLabel('Главное дело').fill('Сдать проект');
    await dialog(page).getByRole('button', { name: 'Поставить' }).click();
    await expect(top3.locator('li').nth(1)).toContainText('Сдать проект');

    await slot(page, 'today-inbox').getByRole('button', { name: 'Записать мысль' }).click();
    await dialog(page).getByLabel('Что сделать').fill('позвонить маме');
    await page.keyboard.press('Enter');
    await finish(page);
    await expect(slot(page, 'today-inbox')).toContainText('позвонить маме');
    await top3.getByRole('button', { name: /^Место 1/ }).click();
    await dialog(page).getByRole('button', { name: /позвонить маме/ }).click();
    await expect(slot(page, 'today-inbox')).not.toContainText('позвонить маме');

    await top3.getByText('Сделано: Сдать проект').locator('..').click();
    await expect(top3).toContainText('1 из 3');
    await page.reload();
    await expect(top3.locator('li').nth(0)).toContainText('позвонить маме');
    await expect(top3.getByRole('checkbox', { name: 'Сделано: Сдать проект' })).toBeChecked();
    await top3.getByRole('button', { name: 'Убрать из топ-3: позвонить маме' }).click();
    await expect(top3.getByRole('button', { name: /^Место 1/ })).toBeVisible();
    await expect(slot(page, 'today-plan')).toContainText('позвонить маме');
  });

  test('занятие отмечается, отметка переживает новое расписание и перезагрузку', async ({ page }) => {
    await openApp(page);
    await seedExternalEvents(page, campusWeek('2026-12-23'));
    const plan = slot(page, 'today-plan');
    const box = plan.getByRole('checkbox', { name: 'Сделано: Введение в телескопы' }).first();
    await box.locator('..').click();
    await expect(box).toBeChecked();
    // Кампус присылает то же расписание заново.
    await seedExternalEvents(page, campusWeek('2026-12-23'));
    await expect(box).toBeChecked();
    await page.reload();
    await expect(box).toBeChecked();
    await expect(plan.getByRole('checkbox', { name: 'Сделано: Ғарыш тарихы' }).first()).not.toBeChecked();
    await expectAccessible(page);
    await box.locator('..').click();
    await expect(box).not.toBeChecked();
    await page.reload();
    await expect(box).not.toBeChecked();
  });

  test('занятие отмечается и в своём окне: в маленьком виджете и на «Неделе» круга нет', async ({ page }) => {
    await openApp(page, '/week');
    await seedExternalEvents(page, campusWeek('2026-12-23'));
    await block(page, /^Введение в телескопы/).first().click();
    await dialog(page).getByText('Сделано', { exact: true }).click();
    await expect(dialog(page).getByRole('checkbox', { name: 'Сделано' })).toBeChecked();
    await expectAccessible(page);
    await page.keyboard.press('Escape');
    await expect(block(page, /^Введение в телескопы.*сделано/)).toHaveCount(1);
    await goTo(page, 'Сегодня');
    const box = slot(page, 'today-plan').getByRole('checkbox', { name: 'Сделано: Введение в телескопы' });
    await expect(box).toBeChecked();
    // Срок отмечает сам кампус.
    await openApp(page, '/week');
    await block(page, /^Эссе о спутниках/).first().click();
    await expect(dialog(page)).toContainText('Взято из кампуса');
    await expect(dialog(page).getByRole('checkbox')).toHaveCount(0);
  });

  test('план дня: дела вместе с парами, «сейчас» по Алматы', async ({ page }) => {
    await openApp(page);
    await seedExternalEvents(page, campusWeek('2026-12-23'));
    const plan = slot(page, 'today-plan');
    await plan.scrollIntoViewIfNeeded();
    await plan.getByRole('button', { name: 'Новое дело' }).click();
    await dialog(page).getByLabel('Что сделать').fill('обед сегодня 13:00');
    await page.keyboard.press('Enter');
    await finish(page);
    await expect(plan.getByRole('button', { name: /^обед, 13:00–14:00/ })).toBeAttached();
    await expect(plan.getByRole('button', { name: /^Введение в телескопы/ })).toBeAttached();
    await expect(plan).toContainText('осталось 3');
    await plan.getByText('Сделано: обед').locator('..').click();
    await expect(plan).toContainText('осталось 2');
    await page.reload();
    await expect(plan).toContainText('осталось 2');
  });

  test('привычки и цели: создание, отметка, серия, прогресс', async ({ page }) => {
    await openApp(page, '/goals');
    await page.getByRole('button', { name: 'Привычка', exact: true }).click();
    await dialog(page).getByLabel('Название').fill('Вода');
    await dialog(page).getByLabel('Сколько раз в день').fill('2');
    await dialog(page).getByRole('button', { name: 'Сохранить' }).click();
    const today = page.getByRole('button', { name: /^Вода, среда/ });
    await today.click();
    await expect(today).toHaveAccessibleName(/1 из 2/);
    await today.click();
    await expect(today).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: /^Вода, вторник/ }).click();
    await page.getByRole('button', { name: /^Вода, вторник/ }).click();
    await expect(page.locator('main')).toContainText('2 дня подряд');

    await page.getByRole('button', { name: 'Цель', exact: true }).click();
    await dialog(page).getByLabel('Название').fill('Прочитать книги');
    await dialog(page).getByRole('button', { name: 'Сохранить' }).click();
    await expect(dialog(page)).toContainText('Число больше нуля');
    await dialog(page).getByLabel('Нужно', { exact: true }).fill('4');
    await dialog(page).getByLabel('Чего').fill('книг');
    await dialog(page).getByRole('button', { name: 'Сохранить' }).click();
    await page.getByRole('button', { name: 'Прибавить: Прочитать книги' }).click();
    await expect(page.locator('main')).toContainText('1 из 4 книг');

    await page.getByRole('button', { name: 'Цель', exact: true }).click();
    await dialog(page).getByLabel('Название').fill('Права');
    await dialog(page).getByText('Шаги', { exact: true }).click();
    for (const step of ['Теория', 'Город']) {
      await dialog(page).getByLabel('Новый шаг').fill(step);
      await page.keyboard.press('Enter');
    }
    await dialog(page).getByRole('button', { name: 'Сохранить' }).click();
    await page.getByText('Теория', { exact: true }).click();
    await expect(page.getByRole('progressbar', { name: 'Права' })).toHaveAttribute('aria-valuenow', '50');

    // Простая и сделанная цель стала числом: прежняя отметка не держит её на 100%.
    await page.getByRole('button', { name: 'Цель', exact: true }).click();
    await dialog(page).getByLabel('Название').fill('Бег');
    await dialog(page).getByText('Сделано', { exact: true }).click();
    await dialog(page).getByRole('button', { name: 'Сохранить' }).click();
    await page.getByRole('checkbox', { name: 'Сделано' }).click({ force: true });
    await expect(page.getByRole('progressbar', { name: 'Бег' })).toHaveAttribute('aria-valuenow', '100');
    await page.getByRole('button', { name: 'Изменить цель: Бег' }).click();
    await dialog(page).getByText('Число', { exact: true }).click();
    await dialog(page).getByLabel('Нужно', { exact: true }).fill('10');
    await dialog(page).getByRole('button', { name: 'Сохранить' }).click();
    await expect(page.locator('main')).toContainText('0 из 10');
    await expect(page.getByRole('progressbar', { name: 'Бег' })).toHaveAttribute('aria-valuenow', '0');
    await page.getByRole('button', { name: 'Изменить цель: Бег' }).click();
    await dialog(page).getByRole('button', { name: 'Удалить' }).click();

    await goTo(page, 'Сегодня');
    await expect(slot(page, 'goals-habits')).toContainText('1 из 1');
    await expect(slot(page, 'goals-year').getByRole('progressbar', { name: 'Цели года' })).toHaveAttribute('aria-valuenow', '38');
    await page.reload();
    await expect(slot(page, 'goals-habits').getByRole('checkbox', { name: 'Вода 2/2' })).toBeChecked();
    await expect(slot(page, 'goals-year')).toContainText('2 цели');
  });
});

test('неясный и незнакомый статус срока не ломают план и не считаются долгом', async ({ page }) => {
  await openApp(page);
  await seedExternalEvents(page, [
    event('Неясное', { kind: 'deadline', startTime: '12:00', status: 'UNCLEAR' }),
    event('Новое', { kind: 'deadline', startTime: '15:00', status: 'SOMETHING_NEW' }),
  ]);
  const plan = slot(page, 'today-plan');
  await expect(plan.getByRole('button', { name: 'Неясное, до 12:00, Срок, уточняется' })).toBeAttached();
  await expect(plan.getByRole('button', { name: 'Новое, до 15:00, Срок', exact: true })).toBeAttached();
  await expect(plan).toContainText('осталось 1');
  await openApp(page, '/week');
  await expect(block(page, /^Неясное/)).toContainText('уточняется, до 12:00');
  await block(page, /^Неясное/).click();
  await expect(dialog(page)).toContainText('Уточняется');
});

test('в понедельник можно отметить привычку за вчера', async ({ page }) => {
  await page.clock.setSystemTime(new Date('2026-12-28T04:20:00Z'));
  await openApp(page, '/goals');
  await page.getByRole('button', { name: 'Привычка', exact: true }).click();
  await dialog(page).getByLabel('Название').fill('Вода');
  await dialog(page).getByRole('button', { name: 'Сохранить' }).click();
  const yesterday = page.getByRole('button', { name: /^Вода, воскресенье, 27 декабря/ });
  await yesterday.click();
  await expect(yesterday).toHaveAttribute('aria-pressed', 'true');
});

test('быстрый свайп от нижнего края карточки прокручивает, а длину не меняет', async ({ page }) => {
  test.skip(!isPhone(page), 'Проверка пальца');
  await openApp(page, '/week');
  await quickAdd(page, 'Врач сегодня 10:00-11:00');
  const target = block(page, /^Врач/);
  const grid = page.getByRole('region', { name: 'Сетка недели по часам' });
  const scrolled = () => grid.evaluate((element) => element.scrollTop);
  for (const by of [-90, 90]) {
    await target.scrollIntoViewIfNeeded();
    const box = await target.boundingBox();
    if (!box) throw new Error('Карточка не видна');
    const before = await scrolled();
    const from = { x: box.x + box.width / 2, y: box.y + box.height - 5 };
    await drag(page, from, { x: from.x, y: from.y + by }, 0);
    await expect.poll(async () => Math.abs((await scrolled()) - before)).toBeGreaterThan(20);
    await expect(page.locator('[data-ghost]')).toHaveCount(0);
    await expect(target).toHaveAccessibleName(/10:00–11:00/);
  }
  await expect(dialog(page)).toHaveCount(0);
  await page.reload();
  await expect(block(page, /^Врач, 10:00–11:00/)).toBeAttached();
});

test('ссылка из окна виджета на сделанный повтор не теряет отметку', async ({ page }) => {
  await openApp(page, '/week');
  await quickAdd(page, 'Зал каждый день 12:00');
  const today = day(page, 'среда, 23 декабря').getByRole('button', { name: /^Зал/ });
  await today.click();
  await dialog(page).getByText('Сделано', { exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(today).toHaveAccessibleName(/сделано/);
  const id = (await today.getAttribute('data-item'))?.split(':')[0] ?? '';
  await page.goto(`/week?date=2026-12-23&task=${id}`);
  await expect(dialog(page).getByRole('checkbox', { name: 'Сделано' })).toBeChecked();
  await dialog(page).getByLabel('Название').fill('Зал и бассейн');
  await dialog(page).getByRole('button', { name: 'Сохранить' }).click();
  await expect(block(page, /^Зал и бассейн/)).toHaveAccessibleName(/сделано/);
});

test('заполненный день: кнопки на телефоне не ниже 44px, линия «сейчас» под карточками', async ({ page }) => {
  await openApp(page);
  await seedExternalEvents(page, campusWeek('2026-12-23'));
  for (const text of ['Врач сегодня 14:30-15:30', 'Купить цветы сегодня', 'Старое вчера', 'Старое 2 вчера', 'Старое 3 вчера', 'Старое 4 вчера', 'Старое 5 вчера', 'мысль']) {
    await slot(page, 'today-plan').getByRole('button', { name: 'Новое дело' }).click();
    await dialog(page).getByLabel('Что сделать').fill(text);
    await page.keyboard.press('Enter');
    await finish(page);
  }
  await expect(slot(page, 'today-plan').getByRole('button', { name: /с прошлых дней/ })).toBeVisible();
  if (!isPhone(page)) {
    expect(await page.locator('[data-now]').evaluate((line) => getComputedStyle(line).zIndex)).toBe('auto');
    return;
  }
  const small = await page.locator('main button, main a').evaluateAll((elements) =>
    elements.flatMap((element) => {
      const { width, height } = element.getBoundingClientRect();
      const after = getComputedStyle(element, '::after');
      const area = [Math.max(width, parseFloat(after.width) || 0), Math.max(height, parseFloat(after.height) || 0)];
      return area.some((side) => side < 44) ? [`${element.textContent}: ${area.join('×')}`] : [];
    }),
  );
  expect(small).toEqual([]);
});

test.describe('дела прошлых дней', () => {
  const plan = (page: Page) => slot(page, 'today-plan');
  const old = (page: Page) => plan(page).getByRole('list', { name: 'С прошлых дней' }).filter({ visible: true });

  test('переход через полночь: пометка, «сделано», «на сегодня», в «Неделе» без двойников', async ({ page }) => {
    // 23 декабря, 23:58 в Алматы.
    await page.clock.setSystemTime(new Date('2026-12-23T18:58:00Z'));
    await openApp(page, '/week');
    for (const text of ['Отчёт сегодня 10:00', 'Посылка сегодня', 'Зал каждый день 7:00', 'Идея без даты']) await quickAdd(page, text);
    await seedExternalEvents(page, [event('Пара', { startTime: '10:00', endTime: '11:00' }), event('Срок', { kind: 'deadline', startTime: '18:00', status: 'OPEN' })]);
    await openApp(page);
    await expect(plan(page)).toContainText('Посылка');
    await expect(old(page)).toHaveCount(0);
    await expect(plan(page)).not.toContainText('вчера');

    await page.clock.fastForward('03:00');
    await expect(old(page)).toContainText('вчера');
    if (!isPhone(page)) await plan(page).getByRole('button', { name: /^Ещё|^Отчёт|^Посылка/ }).first().scrollIntoViewIfNeeded();
    await expect(old(page).getByRole('button', { name: 'Отчёт, вчера, 10:00' })).toBeVisible();
    await expect(old(page).getByRole('button', { name: 'Посылка, вчера' })).toBeVisible();
    // Повтор, пара, срок и мысль не переходят. Вчерашнее время ни с чем не пересекается.
    await expect(old(page).getByRole('listitem')).toHaveCount(2);
    await expect(plan(page)).not.toContainText('Пересекается');
    await expect(plan(page)).not.toContainText('Пара');
    await expect(plan(page)).toContainText('осталось 1');

    await old(page).getByText('Сделано: Отчёт').locator('..').click();
    await expect(old(page).getByRole('checkbox', { name: 'Сделано: Отчёт' })).toBeChecked();
    await page.reload();
    await expect(old(page).getByRole('checkbox', { name: 'Сделано: Отчёт' })).toBeChecked();

    await old(page).getByRole('button', { name: 'На сегодня: Посылка' }).click();
    await expect(old(page)).not.toContainText('Посылка');
    await expect(plan(page)).toContainText('осталось 2');
    await page.getByRole('button', { name: 'Отменить' }).click();
    await expect(old(page)).toContainText('Посылка');
    await old(page).getByRole('button', { name: 'На сегодня: Посылка' }).click();
    await expect(plan(page)).toContainText('осталось 2');
    await page.reload();
    await expect(plan(page)).toContainText('осталось 2');

    await openApp(page, '/week');
    if (isPhone(page)) await page.getByRole('button', { name: 'среда, 23 декабря', exact: true }).click();
    await expect(block(page, /^Отчёт/)).toHaveCount(1);
    await expect(day(page, 'среда, 23 декабря').getByRole('button', { name: /^Отчёт, 10:00–11:00, сделано/ })).toBeAttached();
    await expect(block(page, /^Посылка/)).toHaveCount(1);

    // Ещё через сутки сделанное вчера уже не показывается.
    await page.clock.setSystemTime(new Date('2026-12-24T19:01:00Z'));
    await openApp(page);
    await expect(old(page)).toContainText('Посылка');
    await expect(old(page)).not.toContainText('Отчёт');
  });

  test('длинный хвост свёрнут, даты у старых, топ-3 берёт их на сегодня', async ({ page }) => {
    await openApp(page, '/week');
    for (const text of ['Сегодняшнее сегодня', 'Старое 1 вчера', 'Старое 2 вчера', 'Старое 3 вчера', 'Старое 4 вчера', 'Старое 5 позавчера']) await quickAdd(page, text);
    await openApp(page);
    await expect(old(page).getByRole('button', { name: /^Старое/ })).toHaveCount(isPhone(page) ? 3 : 1);
    await expect(plan(page)).toContainText('осталось 1');
    await old(page).getByRole('button', { name: /^Ещё \d с прошлых дней/ }).click();
    await expect(dialog(page).getByRole('listitem')).toHaveCount(5);
    await expect(dialog(page).getByRole('button', { name: 'Старое 5, 21 декабря' })).toBeVisible();
    await expectAccessible(page);
    await dialog(page).getByRole('button', { name: 'На сегодня: Старое 5' }).click();
    await expect(dialog(page).getByRole('listitem')).toHaveCount(4);
    // Отмена доступна в самом окне, а не под ним.
    await expect(dialog(page).getByRole('status')).toContainText('На сегодня: Старое 5');
    await dialog(page).getByRole('button', { name: 'Отменить' }).click();
    await expect(dialog(page).getByRole('listitem')).toHaveCount(5);
    await expect(dialog(page).getByRole('button', { name: 'Отменить' })).toHaveCount(0);
    await dialog(page).getByRole('button', { name: 'На сегодня: Старое 5' }).click();
    await expect(dialog(page).getByRole('listitem')).toHaveCount(4);
    await page.keyboard.press('Escape');

    await slot(page, 'today-top3').getByRole('button', { name: /^Место 1/ }).click();
    await dialog(page).getByRole('button', { name: /^Старое 1/ }).click();
    await expect(slot(page, 'today-top3')).toContainText('Старое 1');
    await expect(plan(page)).toContainText('осталось 3');
    await expectAccessible(page);

    // Отдельное окно: маленькое показывает старое, только когда сегодняшнее кончилось.
    await page.setViewportSize({ width: 260, height: 200 });
    await page.goto('/widget/today-plan?size=S');
    await expect(page.getByRole('button', { name: 'С прошлых дней: 3 дела' })).toBeVisible();
    await expect(page.locator('main')).not.toContainText('вчера');
    await page.setViewportSize({ width: 380, height: 420 });
    await page.goto('/widget/today-plan?size=M');
    await page.locator('main').getByRole('button', { name: 'На сегодня: Старое 2' }).click();
    await expect(page.locator('main')).toContainText('осталось 4');
  });
});

test.describe('другой часовой пояс', () => {
  test.use({ timezoneId: 'America/New_York' });

  test('у пар «сейчас» по Алматы, у дел по часам устройства', async ({ page }) => {
    // В Нью-Йорке 22 декабря, 23:20. В Алматы уже среда, 09:20: первая пара ещё идёт.
    await openApp(page);
    await seedExternalEvents(page, campusWeek('2026-12-23'));
    await page.setViewportSize({ width: 400, height: 300 });
    await page.goto('/widget/today-plan?size=S');
    await expect(page.locator('main')).toContainText('Введение в телескопы');
    await page.goto('/widget/today-plan?size=M');
    await expect(page.locator('main')).toContainText('по времени Алматы');
    await expect(page.locator('main li')).toHaveCount(2);
  });
});

test('без сети всё работает и сохраняется', async ({ page }) => {
  await openApp(page, '/week');
  await reloadOffline(page);
  await quickAdd(page, 'Врач сегодня 15:00');
  await expect(block(page, /^Врач, 15:00/)).toBeAttached();
  await page.reload();
  await expect(block(page, /^Врач, 15:00/)).toBeAttached();
  await page.goto('/goals');
  await page.getByRole('button', { name: 'Привычка', exact: true }).click();
  await dialog(page).getByLabel('Название').fill('Зарядка');
  await dialog(page).getByRole('button', { name: 'Сохранить' }).click();
  await expect(page.getByRole('button', { name: /^Зарядка, среда/ })).toBeVisible();
});

test('виджет в отдельном окне: правка живая, форма открывается в главном окне', async ({ page, context }) => {
  await openApp(page, '/week');
  const widget = await context.newPage();
  await widget.clock.install({ time: start });
  await widget.setViewportSize({ width: 360, height: 280 });
  await widget.goto('/widget/today-plan?size=M');
  await expect(widget.getByText('На сегодня ничего не запланировано')).toBeVisible();
  await quickAdd(page, 'Врач сегодня 15:00');
  await expect(widget.locator('main li')).toContainText('Врач');
  await widget.getByText('Сделано: Врач').locator('..').click();
  await block(page, /^Врач/).click();
  await expect(dialog(page).getByRole('checkbox', { name: 'Сделано' })).toBeChecked();
  const opened = context.waitForEvent('page');
  await widget.getByRole('button', { name: /^Врач/ }).click();
  const main = await opened;
  await expect(main.getByRole('dialog').getByLabel('Название')).toHaveValue('Врач');
  // «+» открывает там же короткую строку, и день уже сегодняшний.
  const added = context.waitForEvent('page');
  await widget.getByRole('button', { name: 'Новое дело' }).click();
  const fresh = await added;
  await fresh.getByRole('dialog').getByLabel('Что сделать').fill('Купить хлеб');
  await expect(fresh.getByRole('dialog')).toContainText('Сегодня');
  await fresh.keyboard.press('Enter');
  await fresh.getByRole('dialog').getByRole('button', { name: 'Готово' }).click();
  await expect(fresh.getByRole('dialog')).toHaveCount(0);
});

test('плотный день: ничего не теряется, доступность по axe', async ({ page }) => {
  test.slow();
  await openApp(page, '/week');
  await seedExternalEvents(page, [
    ...campusWeek('2026-12-23'),
    ...['А', 'Б', 'В', 'Г'].map((title) => event(`Пара ${title}`, { startTime: '10:00', endTime: '11:30' })),
  ]);
  await quickAdd(page, 'Врач сегодня 10:30-11:00');
  await quickAdd(page, 'Купить цветы сегодня');
  const more = day(page, 'среда, 23 декабря').getByRole('button', { name: /^ещё \d/ });
  await more.click();
  await expect(dialog(page).getByRole('listitem').first()).toBeVisible();
  await expectAccessible(page);
  await page.keyboard.press('Escape');
  await expectNoSideScroll(page);
  await expectAccessible(page);
  await block(page, /^Купить цветы/).click();
  await dialog(page).getByText('Неделя', { exact: true }).click();
  await expectAccessible(page);
  await page.keyboard.press('Escape');
  for (const path of ['/today', '/goals']) {
    await openApp(page, path);
    await expectAccessible(page);
    await expectNoSideScroll(page);
  }
});
