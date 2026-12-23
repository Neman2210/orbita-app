import type { ElectronApplication } from '@playwright/test';
import { demoApi, type DemoApi } from '../../src/features/projects/testing/answers.ts';
import { expect, launch, test } from './helpers.ts';

/** Ни одно имя не находится: в интернет не уйдёт и то, что тест не подменил. */
const noNetwork = ['--host-resolver-rules=MAP * ~NOTFOUND'];
const secret = 'demo-youtube-key-6f7g8h9i0j';

/**
 * Настоящие окно, preload и CSP. Сеть отвечает выдуманным, наружу не уходит ничего. Хранилище ключей подменено
 * памятью main: настоящее (safeStorage) делает и проверяет задача desktop.
 */
async function prepare(app: ElectronApplication, api: DemoApi) {
  const asked: string[] = [];
  await app.context().route(/^https:/, (route) => {
    const url = route.request().url();
    asked.push(url);
    const reply = Object.entries(api).find(([part]) => url.includes(part))?.[1];
    if (!reply) return route.abort();
    return route.fulfill({
      status: reply.status ?? 200,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*', ...reply.headers },
      body: JSON.stringify(reply.body),
    });
  });
  await app.evaluate(({ ipcMain }) => {
    const memory = new Map<string, string>();
    const handlers: Record<string, (key: string, value: string) => unknown> = {
      'secrets:is-persistent': () => true,
      'secrets:get': (key) => memory.get(key) ?? null,
      'secrets:set': (key, value) => void memory.set(key, value),
      'secrets:delete': (key) => void memory.delete(key),
    };
    for (const [channel, handler] of Object.entries(handlers)) {
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, (_event, key: string, value: string) => handler(key, value));
    }
  });
  return asked;
}

test('цифры через CSP приложения, ключ через мост, кеш переживает перезапуск', async ({ userData }) => {
  test.slow();
  const first = await launch(userData, noNetwork);
  const view = await first.firstWindow();
  const problems: string[] = [];
  view.on('console', (message) => {
    if (['error', 'warning'].includes(message.type())) problems.push(message.text());
  });
  const asked = await prepare(first, demoApi());
  await view.getByRole('link', { name: 'Проекты', exact: true }).click();
  await view.getByRole('button', { name: 'Создать проект' }).click();
  const dialog = view.getByRole('dialog');
  await dialog.getByLabel('Название').fill('Антенна');
  await dialog.getByLabel('Репозиторий или канал').fill('sputnik-lab/antenna');
  await dialog.getByLabel('Репозиторий или канал').press('Enter');
  await dialog.getByLabel('Репозиторий или канал').fill('@orbital-demo');
  await dialog.getByRole('button', { name: 'Сохранить' }).click();
  await expect(view.locator('[data-metric="stars"]')).toContainText('128');
  await view.getByRole('button', { name: 'Ввести ключ' }).click();
  await dialog.getByLabel(/^Ключ/).fill(secret);
  await dialog.getByRole('button', { name: 'Сохранить' }).click();
  await expect(view.locator('[data-metric="subscribers"]')).toContainText('1\u00a0240');
  await view.screenshot({ path: 'test-results/projects-screen/electron.png' });
  expect(problems).toEqual([]);
  expect(asked.some((url) => url.includes(secret))).toBe(false);
  await first.close();

  const second = await launch(userData, noNetwork);
  const again = await second.firstWindow();
  const later = await prepare(second, {});
  await again.getByRole('link', { name: 'Проекты', exact: true }).click();
  await expect(again.locator('[data-metric="stars"]')).toContainText('128');
  await expect(again.locator('[data-metric="subscribers"]')).toContainText('1\u00a0240');
  // Цифры свежие: запросов нет.
  expect(later).toEqual([]);
  await second.close();
});

test('хранилища ключей ещё нет: понятный отказ, ключ не показан и не записан', async ({ userData }) => {
  const app = await launch(userData, noNetwork);
  const view = await app.firstWindow();
  await view.getByRole('link', { name: 'Настройки', exact: true }).click();
  const field = view.getByRole('textbox', { name: 'Ключ YouTube' });
  // Когда desktop подключит safeStorage, отказа не будет и эта проверка станет не нужна.
  const isReady = await view.evaluate(() => window.orbita?.secrets.isPersistent() ?? false);
  if (isReady) await app.close();
  test.skip(isReady, 'Хранилище уже подключено');
  await field.fill(secret);
  await field.press('Enter');
  await expect(view.getByText(/Не удалось сохранить ключ: хранилище/)).toBeVisible();
  expect(await view.locator('main').innerText()).not.toContain(secret);
  await app.close();
});
