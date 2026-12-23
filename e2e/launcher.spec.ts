import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, expectNoSideScroll, isPhone, openApp, test } from './helpers.ts';

/** Настоящие сайты и `tg://` не открываются: только запоминаем адрес. */
const catchLinks = (page: Page) =>
  page.addInitScript(() => {
    const opened: string[] = [];
    Object.assign(window, { opened });
    window.open = (url) => (opened.push(String(url)), null);
  });
const opened = (page: Page) => page.evaluate(() => (window as unknown as { opened: string[] }).opened);

async function addSite(page: Page, address: string, title: string) {
  await page.getByRole('button', { name: 'Добавить ярлык' }).click();
  await page.getByLabel('Адрес').fill(address);
  await page.getByRole('textbox', { name: 'Название' }).fill(title);
  await page.getByRole('button', { name: 'Добавить', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

const act = async (page: Page, title: string, action: string) => {
  await page.getByRole('button', { name: `Действия: ${title}` }).click();
  await page.getByRole('menuitem', { name: action }).click();
};

const axe = async (page: Page) => {
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map(({ id, nodes }) => [id, nodes[0]?.html])).toEqual([]);
};

/** Зона касания: сама кнопка или её невидимое расширение. */
const smallTargets = (page: Page) =>
  page.locator('main button, main label, dialog button, dialog label, dialog input:not([type=radio], [type=checkbox])').evaluateAll((all) =>
    all
      .filter((element) => element.checkVisibility() && !element.matches('label[for]'))
      .map((element) => {
        const box = element.getBoundingClientRect();
        const grown = ['::before', '::after']
          .map((pseudo) => getComputedStyle(element, pseudo))
          .filter(({ content, position }) => content !== 'none' && position === 'absolute');
        const width = Math.max(box.width, ...grown.map((style) => parseFloat(style.width) || 0));
        const height = Math.max(box.height, ...grown.map((style) => parseFloat(style.height) || 0));
        return { name: element.getAttribute('aria-label') ?? element.textContent, width, height };
      })
      .filter(({ width, height }) => width < 43.5 || height < 43.5),
  );

test('готовые ярлыки открывают ссылки для телефона', async ({ page }) => {
  await catchLinks(page);
  await openApp(page, '/launcher');
  for (const title of ['Claude', 'ChatGPT', 'Safari', 'Telegram']) {
    await page.getByRole('button', { name: title, exact: true }).click();
  }
  expect(await opened(page)).toEqual(['https://claude.ai/new', 'https://chatgpt.com/', 'https://www.google.com/', 'tg://']);
});

test('свой ярлык: адрес проверяется, правка, порядок, удаление и возврат', async ({ page }) => {
  await catchLinks(page);
  await openApp(page, '/launcher');
  await page.getByRole('button', { name: 'Добавить ярлык' }).click();
  await page.getByLabel('Адрес').fill('javascript:alert(1)');
  await page.getByRole('button', { name: 'Добавить', exact: true }).click();
  await expect(page.getByText('Нужен адрес сайта, например youtube.com')).toBeVisible();
  await page.keyboard.press('Escape');

  await addSite(page, 'site.test/a', 'Мой сайт');
  await page.getByRole('button', { name: 'Мой сайт', exact: true }).click();
  expect(await opened(page)).toEqual(['https://site.test/a']);

  await act(page, 'Мой сайт', 'Изменить');
  await page.getByRole('textbox', { name: 'Название' }).fill('Курсы');
  await page.getByTitle('Книга').click();
  await page.getByTitle('Синий').click();
  await page.getByRole('button', { name: 'Сохранить' }).click();
  await act(page, 'Курсы', 'Поставить раньше');
  const names = page.locator('main ul').first().locator('li > button');
  await expect(names).toHaveText(['Claude', 'ChatGPT', 'Safari', 'Курсы', 'Telegram']);
  await page.reload();
  await expect(names).toHaveText(['Claude', 'ChatGPT', 'Safari', 'Курсы', 'Telegram']);

  await act(page, 'ChatGPT', 'Удалить');
  await expect(names).toHaveText(['Claude', 'Safari', 'Курсы', 'Telegram']);
  await page.getByRole('button', { name: 'Вернуть' }).click();
  await expect(names).toHaveText(['Claude', 'ChatGPT', 'Safari', 'Курсы', 'Telegram']);
});

test('набор на телефоне открывает приложения по одному', async ({ page }) => {
  await catchLinks(page);
  await openApp(page, '/launcher');
  await page.getByRole('button', { name: 'Создать набор' }).click();
  await page.getByRole('button', { name: 'Создать', exact: true }).click();
  await expect(page.getByText('Отметь хотя бы один ярлык')).toBeVisible();
  await page.getByRole('textbox', { name: 'Название' }).fill('Учёба');
  const dialog = page.getByRole('dialog');
  await dialog.getByText('Claude', { exact: true }).click();
  await dialog.getByText('Telegram', { exact: true }).click();
  await page.getByRole('button', { name: 'Создать', exact: true }).click();
  await page.getByRole('button', { name: 'Открыть набор «Учёба»' }).click();
  await dialog.getByRole('button', { name: 'Telegram' }).click();
  expect(await opened(page)).toEqual(['tg://']);
});

test('вид: axe, касание, без прокрутки вбок, три палитры', async ({ page }) => {
  test.slow();
  const device = isPhone(page) ? 'mobile' : 'desktop';
  await openApp(page, '/launcher');
  await addSite(page, 'youtube.test', 'Очень длинное название ярлыка про лекции');
  await page.getByRole('button', { name: 'Создать набор' }).click();
  await page.getByRole('textbox', { name: 'Название' }).fill('Учёба утром');
  await page.getByRole('dialog').getByText('Claude', { exact: true }).click();
  await page.getByRole('dialog').getByText('Safari', { exact: true }).click();
  await page.getByRole('button', { name: 'Создать', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  for (const [name, title] of Object.entries({ green: 'Зелёная', red: 'Красная', cyan: 'Сине-голубая' })) {
    await openApp(page, '/settings');
    await page.getByText(title, { exact: true }).click();
    await openApp(page, '/launcher');
    await expect(page.getByRole('heading', { name: 'Учёба утром' })).toBeVisible();
    await page.waitForTimeout(300);
    await page.screenshot({ path: `test-results/launcher/page-${device}-${name}.png`, fullPage: true });
    await axe(page);
    await expectNoSideScroll(page);
  }
  if (isPhone(page)) expect(await smallTargets(page)).toEqual([]);
  for (const [name, button] of [['item', 'Добавить ярлык'], ['set', 'Новый набор']] as const) {
    await page.getByRole('button', { name: button }).click();
    if (name === 'set') await page.getByRole('dialog').getByText('Claude', { exact: true }).click();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `test-results/launcher/${name}-${device}.png` });
    await axe(page);
    if (isPhone(page)) expect(await smallTargets(page)).toEqual([]);
    await page.keyboard.press('Escape');
  }

  // Виджет во всех размерах, в том числе с лишними ярлыками.
  for (const [size, width, height] of [['S', 220, 180], ['M', 360, 270], ['L', 420, 460]] as const) {
    await page.setViewportSize({ width, height });
    await page.goto(`/widget/launcher-quick?size=${size}`);
    await expect(page.getByRole('button', { name: 'Claude' })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `test-results/launcher/widget-${size}-${device}.png` });
    expect(await smallTargets(page), size).toEqual([]);
    const last = page.locator('main li button').last();
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport({ ratio: 0.95 });
  }
});
