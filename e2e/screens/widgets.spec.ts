import { toIsoDate } from '../../src/lib/date.ts';
import { campusWeek } from '../../src/test/externalFixture.ts';
import { expect, isPhone, openApp, seedExternalEvents, test } from '../helpers.ts';

const folder = 'test-results/preview';

test('режим правки', async ({ page }) => {
  await openApp(page);
  await seedExternalEvents(page, campusWeek(toIsoDate(new Date())));
  await page.getByRole('button', { name: 'Изменить экран' }).click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${folder}/edit-${isPhone(page) ? 'mobile' : 'desktop'}-green.png` });
});

test('весь экран «Сегодня» с занятиями', async ({ page }) => {
  await openApp(page);
  await seedExternalEvents(page, campusWeek(toIsoDate(new Date())));
  await expect(page.locator('[data-widget="campus-next"] li').first()).toBeAttached();
  await page.screenshot({ path: `${folder}/today-full-${isPhone(page) ? 'mobile' : 'desktop'}.png`, fullPage: true });
});

test('отдельные окна виджетов', async ({ page }) => {
  await openApp(page);
  await seedExternalEvents(page, campusWeek(toIsoDate(new Date())));
  const sizes = { S: [240, 190], M: [360, 280], L: [460, 460], XL: [760, 420] } as const;
  const ids = ['today-date', 'campus-next', 'today-top3', 'today-plan', 'projects-stats', 'launcher-quick', 'goals-habits'];
  if (isPhone(page)) {
    // Одно окно во весь экран телефона и ПК: виджет обязан заполнить любое.
    for (const [width, height, name] of [[390, 844, '390'], [1440, 900, '1440']] as const) {
      await page.setViewportSize({ width, height });
      await page.goto('/widget/campus-next?size=XL');
      await expect(page.locator('main > section')).toBeVisible();
      await page.screenshot({ path: `${folder}/widget-campus-next-full-${name}.png` });
    }
    return;
  }
  for (const id of ids) {
    for (const [size, [width, height]] of Object.entries(sizes)) {
      await page.setViewportSize({ width, height });
      await page.goto(`/widget/${id}?size=${size}`);
      await expect(page.locator('main > section')).toBeVisible();
      if ((await page.locator('main').getAttribute('data-size')) !== size) continue;
      await page.waitForTimeout(150);
      await page.screenshot({ path: `${folder}/widget-${id}-${size}.png` });
    }
  }
});
