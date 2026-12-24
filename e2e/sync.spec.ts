import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, expectNoSideScroll, isPhone, openApp, test } from './helpers.ts';
import { button, card, fakeSupabase, password, project, signIn, status, synced } from './syncSite.ts';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const note = (n: number, title: string, updatedAt: number, more: object = {}) => ({
  id: uuid(n), createdAt: 1, updatedAt, deletedAt: null, deviceId: 'copy', folderId: null, title, content: null,
  plainText: '', color: null, pinned: false, trashedAt: null, conflictOf: null, order: 0, ...more,
});
const backup = (notes: object[], more: object = {}) => ({
  name: 'orbita.json',
  mimeType: 'application/json',
  buffer: Buffer.from(JSON.stringify({ format: 'orbita-backup', version: 1, createdAt: 1_766_500_000_000, appVersion: '0', tables: { notes, ...more } })),
});

async function importNotes(page: Page, notes: object[]) {
  await page.getByLabel('Файл резервной копии').setInputFiles(backup(notes));
  await button(page, 'Восстановить').click();
  await expect(page.getByText('Копия восстановлена')).toBeVisible();
}

const expectAccessible = async (page: Page) => expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

/** Всё, что приложение оставило на диске браузера. */
const storedText = (page: Page) =>
  page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const open = indexedDB.open('orbita');
      open.onsuccess = () => resolve(open.result);
    });
    const names = [...db.objectStoreNames];
    const transaction = db.transaction(names);
    const rows = await Promise.all(
      names.map((name) => new Promise((resolve) => {
        const all = transaction.objectStore(name).getAll();
        all.onsuccess = () => resolve(all.result);
      })),
    );
    db.close();
    return JSON.stringify([rows, { ...localStorage }, { ...sessionStorage }]);
  });

test('два устройства: вход, обмен, работа без сети, выход', async ({ page, context, browser }) => {
  const { server } = await fakeSupabase(context);
  await openApp(page, '/settings');
  await expect(status(page, 'Не подключено')).toBeVisible();
  await button(page, 'Как подключить').click();
  await expect(page.getByText('Секретный ключ не нужен.')).toBeVisible();
  await expectAccessible(page);
  await importNotes(page, [note(1, 'С первого устройства', 10)]);
  await signIn(page);
  await expect(status(page, synced)).toBeVisible();
  await expect(page.getByText('нужно войти снова')).toBeVisible();
  await expectAccessible(page);
  await expectNoSideScroll(page);
  expect(server.dump('one@example.com')).toContainEqual(expect.objectContaining({ title: 'С первого устройства' }));
  const stored = await storedText(page);
  expect(stored).not.toContain(password);
  expect(stored).not.toContain('refresh');

  const other = await browser.newContext({ viewport: page.viewportSize(), baseURL: 'http://localhost:' + (process.env.PORT ?? 4173) });
  await fakeSupabase(other, server);
  const second = await other.newPage();
  await openApp(second, '/settings');
  await signIn(second);
  await expect(status(second, synced)).toBeVisible();

  await other.setOffline(true);
  await expect(status(second, 'Нет сети')).toBeVisible();
  await importNotes(second, [note(2, 'Без сети', 20)]);
  await expect(card(second)).toContainText('Ждёт отправки: 1 запись');
  await other.setOffline(false);
  await expect(status(second, synced)).toBeVisible();
  await expect(card(second)).not.toContainText('отправки');

  await button(page, 'Синхронизировать').click();
  await expect(status(page, synced)).toBeVisible();
  await expect.poll(() => storedText(page)).toContain('Без сети');

  await button(page, 'Выйти').click();
  await expectAccessible(page);
  await page.getByRole('dialog').getByRole('button', { name: 'Выйти' }).click();
  await expect(status(page, 'Нужно войти снова')).toBeVisible();
  expect(await storedText(page)).toContain('С первого устройства');
  await other.close();
});

test.describe('ошибки входа', () => {
  test.use({ ignoredErrors: [[/Failed to load resource/], { scope: 'test' }] });

  test('секретный ключ не уходит в сеть, неверный пароль и проект без таблиц объяснены', async ({ page, context }) => {
    const { requests, state } = await fakeSupabase(context);
    await openApp(page, '/settings');
    await page.getByLabel('Адрес проекта').fill('http://demo.supabase.co');
    await page.getByLabel('Публичный ключ').fill('sb_secret_demo');
    await button(page, 'Войти').click();
    await expect(page.getByText('Адрес должен начинаться с https://')).toBeVisible();
    await page.getByLabel('Адрес проекта').fill(project);
    await button(page, 'Войти').click();
    await expect(page.getByText('Это секретный ключ')).toBeVisible();
    await expect(page.getByLabel('Публичный ключ')).toHaveValue('');
    expect(requests).toEqual([]);
    expect(await storedText(page)).not.toContain('sb_secret');
    await expectAccessible(page);

    await signIn(page, 'one@example.com', 'не тот');
    await expect(page.getByRole('alert')).toContainText('Почта или пароль не подошли');
    await expect(page.getByLabel('Пароль')).toHaveValue('');

    state.broken = { status: 404, body: { code: 'PGRST202', message: 'Could not find the function' } };
    await signIn(page);
    await expect(page.getByRole('alert')).toContainText('нет таблиц «Орбиты»');
    await expect(status(page, 'Не подключено')).toBeVisible();
    state.broken = null;
    await signIn(page);
    await expect(status(page, synced)).toBeVisible();

    state.broken = { status: 401, body: { code: 'PGRST301', message: 'JWT expired' } };
    await button(page, 'Синхронизировать').click();
    await expect(status(page, 'Нужно войти снова')).toBeVisible();
  });
});

test('другая учётная запись: сначала вопрос, данные не смешиваются', async ({ page, context }) => {
  const { server } = await fakeSupabase(context);
  await openApp(page, '/settings');
  await importNotes(page, [note(1, 'Личное первой', 10)]);
  await signIn(page);
  await expect(status(page, synced)).toBeVisible();
  // В браузере вход живёт до перезагрузки.
  await page.reload();
  await expect(status(page, 'Нужно войти снова')).toBeVisible();

  const question = page.getByRole('dialog', { name: 'Другая учётная запись' });
  await signIn(page, 'two@example.com');
  await expect(question).toBeVisible();
  await expectAccessible(page);
  await question.getByRole('button', { name: 'Не входить' }).click();
  await expect(question).toBeHidden();
  expect(server.dump('two@example.com')).toEqual([]);
  expect(await storedText(page)).toContain('Личное первой');

  await signIn(page, 'two@example.com');
  await question.getByRole('button', { name: 'Заменить' }).click();
  await expect(status(page, synced)).toBeVisible();
  expect(await storedText(page)).not.toContain('Личное первой');
  expect(JSON.stringify(server.dump('two@example.com'))).not.toContain('Личное первой');
  expect(JSON.stringify(server.dump('one@example.com'))).toContain('Личное первой');
});

test('две вкладки: вход под другой записью в соседней сразу отключает эту, и новое в старую не уходит', async ({ page, context }) => {
  const { server } = await fakeSupabase(context);
  await openApp(page, '/settings');
  await signIn(page);
  await expect(status(page, synced)).toBeVisible();

  const second = await context.newPage();
  // Вторая вкладка пока не может отправить сама: иначе она опередила бы первую и утечку было бы не увидеть.
  const push = '**/rest/v1/rpc/orbita_push';
  await second.route(push, (route) => route.abort());
  await openApp(second, '/settings');
  await signIn(second, 'two@example.com');
  await second.getByRole('dialog', { name: 'Другая учётная запись' }).getByRole('button', { name: 'Заменить' }).click();
  await expect(status(second, synced)).toBeVisible();

  await expect.soft(status(page, 'Нужно войти снова')).toBeVisible({ timeout: 5_000 });
  await expect.soft(page.getByText('Вход: two@example.com')).toHaveCount(0);

  await importNotes(second, [note(1, 'Только для второй', 10)]);
  await expect(card(second)).toContainText('Ждёт отправки: 1 запись');
  // Дольше задержки отправки после правки: столько первая вкладка ждала бы перед утечкой.
  await page.waitForTimeout(6_000);
  expect(JSON.stringify(server.dump('one@example.com'))).not.toContain('Только для второй');

  await second.unroute(push);
  await button(second, 'Синхронизировать').click();
  await expect.poll(() => JSON.stringify(server.dump('two@example.com'))).toContain('Только для второй');
  expect(JSON.stringify(server.dump('one@example.com'))).not.toContain('Только для второй');
});

test('резервная копия: сохранить, посмотреть, восстановить без потери новых правок', async ({ page }) => {
  await openApp(page, '/settings');
  await importNotes(page, [note(1, 'Первая', 10), note(2, 'Вторая', 10), note(3, 'Третья', 10)]);
  const downloading = page.waitForEvent('download');
  await button(page, 'Сохранить копию').click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/^orbita-\d{4}-\d{2}-\d{2}\.json$/);
  const file = readFileSync(await download.path(), 'utf8');
  expect(file).toContain('Вторая');
  expect(file).not.toMatch(/deviceSettings|syncState|campusCache/);

  // После копии: первую поправили, вторую удалили навсегда.
  await importNotes(page, [note(1, 'Первая, новее', 20), note(2, '', 20, { deletedAt: 20 })]);
  const saved = { name: 'orbita.json', mimeType: 'application/json', buffer: Buffer.from(file) };
  await page.getByLabel('Файл резервной копии').setInputFiles(saved);
  const dialog = page.getByRole('dialog', { name: 'Восстановить из копии' });
  await expect(dialog.getByRole('row', { name: /Заметки/ })).toContainText('1 здесь новее, 1 удалена здесь позже, 1 без изменений');
  await expect(button(page, 'Восстановить')).toBeDisabled();
  await expectAccessible(page);
  await expectNoSideScroll(page);
  await dialog.getByText('Вернуть удалённое').click();
  await button(page, 'Восстановить').click();
  await expect(dialog).toBeHidden();
  await openApp(page, '/notes');
  for (const title of ['Первая, новее', 'Вторая', 'Третья']) await expect(page.getByText(title, { exact: true }).first()).toBeVisible();

  await openApp(page, '/settings');
  const broken = { name: 'x.json', mimeType: 'application/json' };
  await page.getByLabel('Файл резервной копии').setInputFiles({ ...broken, buffer: Buffer.from('{"a":1}') });
  await expect(page.getByRole('alert')).toContainText('Это не копия «Орбиты»');
  await page.getByLabel('Файл резервной копии').setInputFiles({ ...broken, buffer: Buffer.from('{"format":"orbita-backup","version":9}') });
  await expect(page.getByRole('alert')).toContainText('Обнови приложение');
  await expectAccessible(page);
});

/** Для просмотра глазами: `SYNC_SCREENS=1`, снимки в test-results/sync. */
test('снимки', async ({ page, context }) => {
  test.skip(!process.env.SYNC_SCREENS);
  await fakeSupabase(context);
  const device = isPhone(page) ? 'phone' : 'desktop';
  for (const [name, title] of Object.entries({ green: 'Зелёная', red: 'Красная', cyan: 'Сине-голубая' })) {
    await openApp(page, '/settings');
    await page.getByText(title, { exact: true }).click();
    const shot = async (step: string) => {
      await page.waitForTimeout(500);
      await page.screenshot({ path: `test-results/sync/${device}-${name}-${step}.png`, fullPage: step !== 'question' });
    };
    if (name === 'green') {
      await button(page, 'Как подключить').click();
      await shot('form');
    }
    await signIn(page, name === 'red' ? 'two@example.com' : 'one@example.com');
    const question = page.getByRole('dialog', { name: 'Другая учётная запись' });
    await expect(question.or(status(page, synced))).toBeVisible();
    if (await question.isVisible()) {
      await shot('question');
      await question.getByRole('button', { name: 'Объединить' }).click();
    }
    await expect(status(page, synced)).toBeVisible();
    await shot('in');
    await page.getByLabel('Файл резервной копии').setInputFiles(backup([note(1, 'А', 10), note(2, 'Б', 10)], { moods: [{}] }));
    await shot('import');
    await button(page, 'Отмена').click();
  }
});
