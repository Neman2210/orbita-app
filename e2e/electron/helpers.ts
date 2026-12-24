import type {} from '../../electron/shared/bridge.ts';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { noCampus } from '../noCampus.ts';
import { _electron, expect, test as base, type ElectronApplication, type Page } from '@playwright/test';

export { expect };

/** Что было с главным процессом запущенного приложения. */
interface Launched {
  /** Тест сам попросил закрыться. */
  closing: boolean;
  exit: { code: number | null; signal: string | null; time: string } | null;
  stderr: string;
}

let launched: Launched[] = [];

function watch(app: ElectronApplication): void {
  const seen: Launched = { closing: false, exit: null, stderr: '' };
  launched.push(seen);
  const main = app.process();
  main.stderr?.on('data', (part: Buffer) => (seen.stderr = (seen.stderr + part.toString()).slice(-8_000)));
  main.on('exit', (code, signal) => (seen.exit = { code, signal, time: new Date().toISOString() }));
  const close = app.close.bind(app);
  app.close = () => {
    seen.closing = true;
    return close();
  };
}

const describe = ({ closing, exit, stderr }: Launched, index: number) =>
  [
    `Приложение ${index + 1}: ${exit ? `закрылось в ${exit.time}, ${closing ? 'по просьбе теста' : 'само'}` : 'ещё работает'}`,
    // Сбой Windows узнаётся по шестнадцатеричному коду, например 0xc0000005.
    exit && `Код выхода: ${exit.code === null ? 'нет' : `${exit.code} (0x${(exit.code >>> 0).toString(16)})`}, сигнал: ${exit.signal ?? 'нет'}`,
    `stderr главного процесса:\n${stderr.trim() || 'пусто'}`,
  ]
    .filter(Boolean)
    .join('\n');

/** Для отчёта: все приложения, которые запустил этот тест. */
export const describeLaunched = (): string => launched.map(describe).join('\n\n');

/**
 * Настоящее приложение для тестов: невидимое окно, свой профиль, без кампуса и без обоев владельца
 * (`ORBITA_WALLPAPER` пустой или путь к придуманной картинке).
 */
export async function launch(userData: string, args: string[] = [], env: Record<string, string> = {}): Promise<ElectronApplication> {
  const app = await _electron.launch({
    args: [noCampus, ...args, '.'],
    env: { ...process.env, ORBITA_USER_DATA: userData, ORBITA_HIDDEN: '1', ORBITA_WALLPAPER: '', ...env },
  });
  watch(app);
  return app;
}

/** Приложение с пустым временным профилем: данные владельца не затрагиваются. */
export const test = base.extend<{ userData: string; app: ElectronApplication; view: Page; journal: undefined }>({
  // Упал тест или приложение исчезло с ошибкой: в отчёте видно, чем кончился главный процесс.
  journal: [
    // eslint-disable-next-line no-empty-pattern -- Playwright требует деструктуризацию
    async ({}, use, info) => {
      launched = [];
      await use(undefined);
      const crashed = launched.some(({ closing, exit }) => exit !== null && !closing && exit.code !== 0);
      if (launched.length > 0 && (crashed || info.status !== info.expectedStatus)) {
        await info.attach('Главный процесс', { body: describeLaunched(), contentType: 'text/plain' });
      }
    },
    { auto: true },
  ],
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
