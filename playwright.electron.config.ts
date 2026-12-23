import { defineConfig } from '@playwright/test';

/** Собранное приложение в настоящем Electron: `npm run electron:e2e`. */
export default defineConfig({
  testDir: 'e2e/electron',
  outputDir: 'test-results/electron',
  workers: 1,
  // Запуск Electron на занятом компьютере бывает долгим, на свободном эти пределы не задерживают.
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [['list']],
});
