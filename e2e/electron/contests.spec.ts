import type { ElectronApplication, Page } from '@playwright/test';
import { demoSites, type DemoAnswer } from '../../src/features/contests/testing/site.ts';
import { campusNow } from '../../src/lib/date.ts';
import { expect, launch, test } from './helpers.ts';

const { date: today } = campusNow();

/** Сеть заменяется в main: мост, preload, CSP и Worker настоящие, наружу не уходит ничего. */
const answerWith = (app: ElectronApplication, sites: Record<string, DemoAnswer>) =>
  app.evaluate(({ ipcMain }, known) => {
    const seen = globalThis as { asked?: string[] };
    seen.asked = [];
    ipcMain.removeHandler('http:request');
    ipcMain.handle('http:request', (_event, _id: string, { url }: { url: string }) => {
      seen.asked?.push(url);
      const answer = Object.entries(known).find(([part]) => url.includes(part))?.[1] ?? known['*'];
      return { ok: true, status: answer?.status ?? 404, finalUrl: url, contentType: 'text/html', body: answer?.body ?? '' };
    });
  }, sites);
const asked = (app: ElectronApplication) => app.evaluate(() => (globalThis as { asked?: string[] }).asked?.length ?? 0);

const open = async (view: Page) => {
  await view.getByRole('link', { name: 'Конкурсы', exact: true }).click();
  await expect(view.getByRole('heading', { level: 1, name: 'Конкурсы' })).toBeVisible();
};
const finished = async (view: Page) => {
  await expect(view.getByRole('button', { name: 'Обновить', exact: true })).toBeVisible();
  await expect(view.getByText(/^Обновлено /)).toBeVisible({ timeout: 20_000 });
};

test('поиск через настоящий мост и Worker, кеш и отметки переживают перезапуск', async ({ userData }) => {
  // Два запуска приложения подряд: на занятом компьютере обычных 30 секунд не хватает.
  test.slow();
  const first = await launch(userData);
  // Подмена после открытия окна: раньше main ещё не поставил свой обработчик.
  const view = await first.firstWindow();
  await answerWith(first, demoSites(today, 600));
  const problems: string[] = [];
  view.on('console', (message) => {
    if (['error', 'warning'].includes(message.type())) problems.push(message.text());
  });
  view.on('pageerror', (error) => problems.push(error.message));
  const workers: string[] = [];
  view.on('worker', (worker) => workers.push(worker.url()));

  await open(view);
  await finished(view);
  expect(workers.some((url) => url.startsWith('app://orbita/assets/worker-'))).toBe(true);
  await expect(view.getByText(/Открыто 60\d/)).toBeVisible();
  const row = view.locator('main li').filter({ has: view.getByRole('link', { name: 'Орбитальный хакатон' }) });
  await row.getByRole('button', { name: 'Сохранить' }).click();
  await expect(row.getByRole('button', { name: 'Сохранено' })).toBeVisible();
  await view.screenshot({ path: 'test-results/contests-screen/electron.png' });
  expect(problems).toEqual([]);
  await first.close();

  const second = await launch(userData);
  const again = await second.firstWindow();
  await answerWith(second, {});
  await expect(again.locator('[data-widget="contests-next"]')).toContainText('Орбитальный хакатон');
  await open(again);
  await expect(again.getByRole('button', { name: 'Сохранено' }).first()).toBeVisible();
  expect(await asked(second)).toBe(0);
  await second.close();
});

test('окно виджета показывает сроки и пускает Worker', async ({ app, view }) => {
  await answerWith(app, demoSites(today));
  const workers: string[] = [];
  view.on('worker', (worker) => workers.push(worker.url()));
  await open(view);
  await finished(view);
  await view.locator('main li').filter({ hasText: 'Орбитальный хакатон' }).getByRole('button', { name: 'Сохранить' }).click();
  await expect(view.getByRole('button', { name: 'Сохранено' }).first()).toBeVisible();
  const script = workers.find((url) => url.includes('/assets/worker-')) ?? '';
  expect(script).toContain('app://orbita/');

  await view.goto('app://orbita/widget/contests-next?size=M');
  await expect(view.locator('main > section')).toContainText('Орбитальный хакатон');
  const answer = await view.evaluate(
    (url) =>
      new Promise<string>((resolve) => {
        const worker = new Worker(url, { type: 'module' });
        worker.onmessage = ({ data }: MessageEvent<{ type: string }>) => resolve(data.type);
        worker.onerror = () => resolve('ошибка');
      }),
    script,
  );
  expect(answer).toBe('ready');
});
