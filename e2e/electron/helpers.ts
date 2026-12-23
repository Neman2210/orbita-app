import type {} from '../../electron/shared/bridge.ts';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { noCampus } from '../noCampus.ts';
import { _electron, expect, test as base, type ElectronApplication, type Page } from '@playwright/test';

export { expect };

/**
 * Настоящее приложение для тестов: невидимое окно, свой профиль, без кампуса и без обоев владельца
 * (`ORBITA_WALLPAPER` пустой или путь к придуманной картинке).
 */
export const launch = (
  userData: string,
  args: string[] = [],
  env: Record<string, string> = {},
): Promise<ElectronApplication> =>
  _electron.launch({
    args: [noCampus, ...args, '.'],
    env: { ...process.env, ORBITA_USER_DATA: userData, ORBITA_HIDDEN: '1', ORBITA_WALLPAPER: '', ...env },
  });

/** Приложение с пустым временным профилем: данные владельца не затрагиваются. */
export const test = base.extend<{ userData: string; app: ElectronApplication; view: Page }>({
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
  view: async ({ app }, use) => {
    const view = await app.firstWindow();
    await expect(view.locator('main h1')).toBeVisible();
    await use(view);
  },
});
