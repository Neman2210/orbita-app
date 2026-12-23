import { defineConfig, devices } from '@playwright/test';

/** Порт свой у каждого worktree, см. docs/CONTRACTS.md. Сборку делает `npm run e2e`. */
const port = Number(process.env.PORT ?? 4173);
const baseURL = `http://localhost:${port}`;

export default defineConfig({
  testDir: 'e2e',
  testIgnore: ['electron/**', 'screens/**'],
  outputDir: 'test-results/e2e',
  fullyParallel: true,
  workers: 4,
  reporter: [['list']],
  use: { baseURL, locale: 'ru-RU', timezoneId: 'Asia/Almaty', trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    {
      name: 'phone',
      use: { ...devices['Desktop Chrome'], viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
    },
  ],
  webServer: { command: 'npm run preview', env: { PORT: String(port) }, url: baseURL, reuseExistingServer: false },
});
