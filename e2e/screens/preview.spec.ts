import { isPhone, openApp, test } from '../helpers.ts';

const palettes = { green: 'Зелёная', red: 'Красная', cyan: 'Сине-голубая' };

for (const [name, title] of Object.entries(palettes)) {
  test(`экраны, ${name}`, async ({ page }) => {
    const device = isPhone(page) ? 'mobile' : 'desktop';
    await openApp(page, '/settings');
    await page.getByText(title, { exact: true }).click();
    const paths = name === 'green' ? ['settings', 'today', 'week', 'goals', 'notes', 'campus', 'contests', 'projects', 'launcher'] : ['settings', 'today'];
    for (const section of paths) {
      await openApp(page, `/${section}`);
      await page.waitForTimeout(400);
      await page.screenshot({ path: `test-results/preview/${section}-${device}-${name}.png` });
    }
  });
}
