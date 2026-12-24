import AxeBuilder from '@axe-core/playwright';
import type { Page, Route } from '@playwright/test';
import { expect, expectNoSideScroll, goTo, isPhone, openApp, test } from './helpers.ts';

/** Четверг, 24 декабря 2026, 14:04 в Алматы: день из примера владельца. */
const start = new Date('2026-12-24T09:04:00Z');
/** Выдуманный ключ. Настоящий API из тестов недоступен: все его адреса перехвачены. */
const fakeKey = 'test-key-not-real';

test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: start });
  await page.route('https://api.anthropic.com/**', (route) => route.abort());
});

const opener = (page: Page) => page.getByRole('button', { name: 'Чат: записать словами' });
const chat = (page: Page) => page.getByRole('dialog', { name: 'Записать' });
const field = (page: Page) => chat(page).getByLabel('Что записать');
const log = (page: Page) => chat(page).getByRole('log');

async function openChat(page: Page) {
  await opener(page).click();
  await expect(field(page)).toBeFocused();
}
/** Лист выезжает снизу: пока он едет, измерять нечего. */
const settled = (page: Page) => chat(page).evaluate((element) => Promise.all(element.getAnimations({ subtree: true }).map(({ finished }) => finished)).then(() => undefined));
async function send(page: Page, text: string) {
  await field(page).fill(text);
  await field(page).press('Enter');
}
const taskCount = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const open = indexedDB.open('orbita');
        open.onerror = () => reject(new Error(open.error?.message));
        open.onsuccess = () => {
          const all = open.result.transaction('tasks').objectStore('tasks').getAll();
          all.onsuccess = () => {
            open.result.close();
            resolve((all.result as { deletedAt: number | null }[]).filter(({ deletedAt }) => deletedAt === null).length);
          };
          all.onerror = () => reject(new Error(all.error?.message));
        };
      }),
  );

const answer = (route: Route, content: unknown, stop = 'end_turn') =>
  route.fulfill({
    status: 200,
    headers: { 'access-control-allow-origin': '*' },
    json: {
      id: 'msg_test',
      type: 'message',
      role: 'assistant',
      model: 'claude-haiku-5-5',
      content: [{ type: 'text', text: JSON.stringify(content) }],
      stop_reason: stop,
      stop_sequence: null,
      usage: { input_tokens: 1, output_tokens: 1 },
    },
  });
/** Браузер сначала спрашивает разрешение: у запроса есть свои заголовки. */
const preflight = (route: Route) =>
  route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*, authorization', 'access-control-allow-methods': '*' } });

test('встреча из одной фразы появляется в «Неделе», «Отменить» её убирает', async ({ page }, info) => {
  await openApp(page);
  await openChat(page);
  await page.screenshot({ path: info.outputPath('empty.png') });
  await send(page, 'в понедельник у меня встреча в 9 утра');
  await expect(log(page)).toContainText('понедельник, 28 декабря, 09:00–10:00');
  await page.screenshot({ path: info.outputPath('added.png') });
  await chat(page).getByRole('button', { name: 'Открыть: Неделя' }).click();
  await expect(chat(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\/week\?date=2026-12-28/);
  await expect(page.getByRole('button', { name: /Встреча/ }).filter({ visible: true }).first()).toBeVisible();

  // Разговор на месте, отменить можно и позже.
  await openChat(page);
  await chat(page).getByRole('button', { name: 'Отменить' }).click();
  await expect(log(page)).toContainText('Отменено');
  expect(await taskCount(page)).toBe(0);
});

test('прошедшее время: вопрос, до ответа база пуста', async ({ page }, info) => {
  await openApp(page);
  await openChat(page);
  await send(page, 'в четверг в 13:50 встреча');
  await expect(log(page)).toContainText('Этот четверг или следующий?');
  expect(await taskCount(page)).toBe(0);
  await page.screenshot({ path: info.outputPath('question.png') });
  await chat(page).getByRole('button', { name: 'Следующий, 31 декабря' }).click();
  await expect(log(page)).toContainText('четверг, 31 декабря, 13:50–14:50');
  await expect(chat(page).getByRole('group', { name: 'Варианты ответа' })).toHaveCount(0);
  expect(await taskCount(page)).toBe(1);
});

test('клавиатура и доступность', async ({ page }) => {
  await openApp(page);
  if (isPhone(page)) await openChat(page);
  else {
    await opener(page).focus();
    await page.keyboard.press('Control+KeyK');
    await expect(field(page)).toBeFocused();
  }
  await send(page, 'завтра в 9 встреча');
  await expect(chat(page).getByRole('button', { name: 'В 9 вечера' })).toBeVisible();
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map(({ id, nodes }) => [id, nodes[0]?.html])).toEqual([]);
  for (let step = 0; step < 8; step++) await page.keyboard.press('Tab');
  expect(await chat(page).evaluate((element) => element.contains(document.activeElement) || document.activeElement === document.body)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(chat(page)).toHaveCount(0);
  await expect(opener(page)).toBeFocused();
});

test('кнопка не лежит на содержимом, а поле видно над клавиатурой', async ({ page }, info) => {
  await openApp(page);
  await expectNoSideScroll(page);
  if (isPhone(page)) {
    const nav = page.getByRole('navigation', { name: 'Разделы' });
    const [bar, button] = [await nav.boundingBox(), await opener(page).boundingBox()];
    if (!bar || !button) throw new Error('Нет меню');
    expect(button.width).toBeGreaterThanOrEqual(44);
    expect(button.x >= bar.x && button.y >= bar.y && button.x + button.width <= bar.x + bar.width && button.y + button.height <= bar.y + bar.height).toBe(true);
  }
  await page.screenshot({ path: info.outputPath('button.png') });
  await openChat(page);
  await settled(page);
  if (isPhone(page)) {
    // Клавиатура iPhone: видимая часть меньше страницы, а сама страница прежняя.
    await page.evaluate(() => {
      const viewport = window.visualViewport;
      if (!viewport) throw new Error('Нет visualViewport');
      Object.defineProperty(viewport, 'height', { value: 510 });
      viewport.dispatchEvent(new Event('resize'));
    });
    await page.screenshot({ path: info.outputPath('keyboard.png') });
    const [box, title] = [await field(page).boundingBox(), await chat(page).getByRole('heading', { name: 'Записать' }).boundingBox()];
    expect((box?.y ?? 999) + (box?.height ?? 0)).toBeLessThanOrEqual(510);
    expect(title?.y ?? -1).toBeGreaterThanOrEqual(0);
  }
});

test('без ключа честно говорит, что не понял, и ведёт в настройки', async ({ page }) => {
  await openApp(page);
  await openChat(page);
  const phrase = 'мне кажется, хорошо бы нам в конце января всем вместе собраться';
  await send(page, phrase);
  await expect(log(page)).toContainText('Не понял фразу, ничего не записал');
  await expect(field(page)).toHaveValue(phrase);
  await chat(page).getByRole('button', { name: 'Открыть настройки' }).click();
  await expect(page.getByLabel('Ключ Claude', { exact: true })).toBeVisible();
  await expect(page.getByText('Что уходит в Claude:')).toBeVisible();
  expect(await taskCount(page)).toBe(0);
});

test('сложная фраза через Claude: запись, негодный ответ, ключ нигде не виден', async ({ page }) => {
  const bodies: string[] = [];
  let reply: unknown = {
    question: null,
    actions: [{ kind: 'task', title: 'Собраться всем вместе', date: '2027-01-30', startTime: null, endTime: null, recurrence: null }],
  };
  await page.route('https://api.anthropic.com/**', async (route) => {
    if (route.request().method() === 'OPTIONS') return preflight(route);
    bodies.push(route.request().postData() ?? '');
    return answer(route, reply);
  });
  await openApp(page, '/settings');
  await page.getByLabel('Ключ Claude', { exact: true }).fill(fakeKey);
  await page.getByLabel('Ключ Claude', { exact: true }).press('Enter');
  await expect(page.getByRole('button', { name: 'Удалить ключ Claude' })).toBeVisible();
  await expect(page.getByLabel('Ключ Claude', { exact: true })).toHaveValue('');

  await goTo(page, 'Сегодня');
  await openChat(page);
  const phrase = 'мне кажется, хорошо бы нам в конце января всем вместе собраться';
  await send(page, phrase);
  await expect(log(page)).toContainText('Записать так?');
  await expect(log(page)).toContainText('суббота, 30 января 2027 года');
  expect(await taskCount(page)).toBe(0);
  await chat(page).getByRole('button', { name: 'Записать', exact: true }).click();
  await expect(log(page)).toContainText('Добавил');
  expect(await taskCount(page)).toBe(1);

  reply = { question: null, actions: [{ kind: 'deleteEverything' }] };
  await send(page, phrase);
  await expect(log(page)).toContainText('Не удалось разобрать фразу, ничего не записал');
  expect(await taskCount(page)).toBe(1);

  expect(bodies).toHaveLength(2);
  expect(JSON.parse(bodies[0] ?? '{}')).toMatchObject({ model: 'claude-haiku-5-5', messages: [{ role: 'user', content: phrase }] });
  expect(bodies.join()).not.toContain(fakeKey);
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }));
  expect(stored).not.toContain(fakeKey);
});

test('самый узкий телефон: шесть подписей меню с запасом', async ({ page }) => {
  test.skip(!isPhone(page), 'Нижнее меню есть только на телефоне');
  await page.setViewportSize({ width: 320, height: 568 });
  await openApp(page);
  const spare = await page.locator('nav[aria-label="Разделы"] > *').evaluateAll((items) =>
    items.map((item) => {
      const range = document.createRange();
      range.selectNodeContents(item.lastElementChild ?? item);
      return { name: item.textContent, spare: item.getBoundingClientRect().width - range.getBoundingClientRect().width, width: item.getBoundingClientRect().width };
    }),
  );
  expect(spare).toHaveLength(6);
  for (const item of spare) {
    expect(item.spare, item.name ?? '').toBeGreaterThanOrEqual(6);
    expect(item.width, item.name ?? '').toBeGreaterThanOrEqual(44);
  }
});
