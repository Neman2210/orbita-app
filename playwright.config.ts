import { defineConfig, devices } from '@playwright/test';
import { noCampus } from './e2e/noCampus.ts';

/** Порт свой у каждого worktree, см. docs/CONTRACTS.md. Сборку делает `npm run e2e`. */
const port = Number(process.env.PORT ?? 4173);
const baseURL = `http://localhost:${port}`;

export default defineConfig({
  testDir: 'e2e',
  testIgnore: ['electron/**', 'screens/**'],
  outputDir: 'test-results/e2e',
  fullyParallel: true,
  workers: 3,
  // Рядом могут работать другие worktree: ждём состояние дольше, а не добавляем паузы.
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: [['list']],
  use: { baseURL, locale: 'ru-RU', timezoneId: 'Asia/Almaty', trace: 'retain-on-failure', launchOptions: { args: [noCampus] } },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    {
      name: 'phone',
      use: { ...devices['Desktop Chrome'], viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
    },
  ],
  webServer: { command: 'npm run preview', env: { PORT: String(port) }, url: baseURL, reuseExistingServer: false },
});
