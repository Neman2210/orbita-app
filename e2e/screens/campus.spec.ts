import { useFakeCampus } from '../campusBridge.ts';
import { expect, isPhone, openApp, test } from '../helpers.ts';

const palettes = { green: 'Зелёная', red: 'Красная', cyan: 'Сине-голубая' };

for (const [name, title] of Object.entries(palettes)) {
  test(`кампус, ${name}`, async ({ page }) => {
    const device = isPhone(page) ? 'mobile' : 'desktop';
    const shot = async (part: string, fullPage = true) => {
      await page.waitForTimeout(300);
      await page.screenshot({ path: `test-results/campus/${part}-${device}-${name}.png`, fullPage });
    };
    const campus = await useFakeCampus(page);
    await openApp(page, '/settings');
    await page.getByText(title, { exact: true }).click();
    await openApp(page, '/campus');
    await shot('login', false);
    await page.getByRole('button', { name: 'Войти' }).click();
    await expect(page.getByText('Обновлено сегодня')).toBeVisible();
    for (const part of ['lessons', 'assignments', 'grades', 'news']) {
      await openApp(page, `/campus/${part}`);
      if (part === 'news') await page.getByText('Ночь наблюдений переносится').click();
      await shot(part);
    }
    await openApp(page, '/today');
    await shot('today');
    campus.signedIn = false;
    await page.clock.setFixedTime(new Date('2026-12-23T04:45:00Z'));
    await openApp(page, '/campus');
    await expect(page.getByText('Сессия кампуса закончилась')).toBeVisible();
    await shot('expired', false);
  });
}
