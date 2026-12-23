import config from './playwright.config.ts';

/** Скриншоты для просмотра глазами: `vite build`, затем `npm run screens`. */
export default { ...config, testDir: 'e2e/screens', testIgnore: [], outputDir: 'test-results/screens-run' };
