import { defineConfig } from '@playwright/test';

/** Собранное приложение в настоящем Electron: `npm run electron:e2e`. */
export default defineConfig({
  testDir: 'e2e/electron',
  outputDir: 'test-results/electron',
  workers: 1,
  reporter: [['list']],
});
