import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron, expect, test as base, type ElectronApplication, type Page } from '@playwright/test';

export { expect };

export const launch = (userData: string): Promise<ElectronApplication> =>
  _electron.launch({ args: ['.'], env: { ...process.env, ORBITA_USER_DATA: userData } as Record<string, string> });

/** Приложение с пустым временным профилем: данные владельца не затрагиваются. */
export const test = base.extend<{ userData: string; app: ElectronApplication; window: Page }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright требует деструктуризацию
  userData: async ({}, use) => {
    const folder = mkdtempSync(join(tmpdir(), 'orbita-test-'));
    await use(folder);
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  },
  app: async ({ userData }, use) => {
    const app = await launch(userData);
    await use(app);
    await app.close();
  },
  window: async ({ app }, use) => {
    const window = await app.firstWindow();
    await expect(window.locator('main h1')).toBeVisible();
    await use(window);
  },
});
