import { expect, test as base, type Page } from '@playwright/test';
import type { ExternalEventInput, ExternalSource } from '../src/data/schema.ts';

export const sections = [
  { path: '/today', title: 'Сегодня' },
  { path: '/week', title: 'Неделя' },
  { path: '/goals', title: 'Цели' },
  { path: '/notes', title: 'Заметки' },
  { path: '/campus', title: 'Кампус' },
  { path: '/contests', title: 'Конкурсы' },
  { path: '/projects', title: 'Проекты' },
  { path: '/launcher', title: 'Запуск' },
  { path: '/settings', title: 'Настройки' },
] as const;

export type SectionTitle = (typeof sections)[number]['title'];

/**
 * `test` с проверкой консоли: любая ошибка или предупреждение на странице роняет тест.
 * Если ошибка ожидаема, добавь её в `ignoredErrors` через `test.use`.
 */
export const test = base.extend<{ ignoredErrors: RegExp[]; consoleGuard: void }>({
  ignoredErrors: [[], { option: true }],
  consoleGuard: [
    async ({ page, ignoredErrors }, use) => {
      const problems: string[] = [];
      page.on('console', (message) => {
        if (message.type() === 'error' || message.type() === 'warning') problems.push(message.text());
      });
      page.on('pageerror', (error) => problems.push(error.message));
      await use();
      expect(problems.filter((text) => !ignoredErrors.some((ignored) => ignored.test(text)))).toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };

export const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 768;

/** Открывает адрес и ждёт, пока раздел и шрифты готовы. */
export async function openApp(page: Page, path = '/today'): Promise<void> {
  await page.goto(path);
  await expect(page.locator('main h1')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

/** Переходит в раздел через меню, как это делает владелец: на телефоне при необходимости через «Ещё». */
export async function goTo(page: Page, title: SectionTitle): Promise<void> {
  const link = page.getByRole('link', { name: title, exact: true });
  if (isPhone(page) && !(await link.isVisible())) await page.getByRole('button', { name: 'Ещё' }).click();
  await link.click();
  await expect(page).toHaveTitle(`${title} · Орбита`);
}

/** Перезагружает страницу без сети. Первая загрузка должна была пройти с сетью. */
export async function reloadOffline(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.context().setOffline(true);
  await page.reload();
  await expect(page.locator('main h1')).toBeVisible();
}

/**
 * Кладёт внешние события прямо в базу и перезагружает страницу. Приложение уже должно быть открыто.
 * Только выдуманные данные: `campusWeek()` из src/test/externalFixture.ts.
 */
export async function seedExternalEvents(
  page: Page,
  events: readonly ExternalEventInput[],
  source: ExternalSource = 'campus',
): Promise<void> {
  const records = events.map((event) => ({
    courseId: null,
    startTime: null,
    endTime: null,
    room: null,
    teachers: [],
    online: false,
    url: null,
    status: null,
    ...event,
    id: `${source}:${event.externalId}`,
    source,
    updatedAt: Date.now(),
  }));
  await page.evaluate(
    (rows) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('orbita');
        open.onerror = () => reject(new Error(open.error?.message));
        open.onsuccess = () => {
          const transaction = open.result.transaction('externalEvents', 'readwrite');
          rows.forEach((row) => transaction.objectStore('externalEvents').put(row));
          transaction.oncomplete = () => {
            open.result.close();
            resolve();
          };
          transaction.onerror = () => reject(new Error(transaction.error?.message));
        };
      }),
    records,
  );
  await page.reload();
}

/** Страница не прокручивается вбок. */
export async function expectNoSideScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}
