import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';
import type { BrowserContext, Page } from '@playwright/test';
import type { PushItem } from '../src/sync/protocol.ts';
import { MemoryServer } from '../src/sync/testing/memoryServer.ts';
import { expect, expectNoSideScroll, isPhone, openApp, test } from './helpers.ts';

const project = 'https://demo.supabase.co';
const publicKey = 'sb_publishable_demo';
const password = 'придуманный-пароль';
const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');

/** Выдуманный проект Supabase: вход и две функции поверх тестового сервера. В сеть ничего не уходит. */
async function fakeSupabase(context: BrowserContext, server = new MemoryServer()) {
  const requests: string[] = [];
  const state = { broken: null as { status: number; body: object } | null };
  await context.route('https://*.supabase.co/**', async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    const reply = (status: number, body: unknown) => route.fulfill({ status, headers, json: body });
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    requests.push(pathname);
    const body = (request.postDataJSON() ?? {}) as Record<string, unknown>;
    if (pathname === '/auth/v1/token') {
      if (body.password !== password) return reply(400, { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
      const expires = Math.floor(Date.now() / 1000) + 3600;
      const email = String(body.email);
      const token = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: email, exp: expires, role: 'authenticated' })}.подпись`;
      return reply(200, {
        access_token: encodeURI(token),
        token_type: 'bearer',
        expires_in: 3600,
        expires_at: expires,
        refresh_token: 'refresh',
        user: { id: email, email, aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-12-24T00:00:00Z' },
      });
    }
    if (pathname === '/auth/v1/logout') return route.fulfill({ status: 204, headers });
    if (state.broken) return reply(state.broken.status, state.broken.body);
    const payload = (request.headers().authorization ?? '').split('.')[1];
    const user = payload ? (JSON.parse(Buffer.from(payload, 'base64url').toString()) as { sub: string }).sub : null;
    const api = server.connect(user);
    if (pathname === '/rest/v1/rpc/orbita_push') return reply(200, await api.push(JSON.parse(String(body.p_items)) as PushItem[]));
    if (pathname === '/rest/v1/rpc/orbita_pull') return reply(200, await api.pull(Number(body.p_after)));
    return reply(404, {});
  });
  return { server, requests, state };
}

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

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
/** Состояние синхронизации, а не область сообщений: у неё та же роль. */
const card = (page: Page) => page.locator('main').getByRole('status');
const status = (page: Page, name: string | RegExp) => card(page).getByRole('heading', { name });
const synced = /^Синхронизировано /;

async function importNotes(page: Page, notes: object[]) {
  await page.getByLabel('Файл резервной копии').setInputFiles(backup(notes));
  await button(page, 'Восстановить').click();
  await expect(page.getByText('Копия восстановлена')).toBeVisible();
}

async function signIn(page: Page, email = 'one@example.com', secret = password) {
  await page.getByLabel('Адрес проекта').fill(project);
  await page.getByLabel('Публичный ключ').fill(publicKey);
  await page.getByLabel('Почта').fill(email);
  await page.getByLabel('Пароль').fill(secret);
  await button(page, 'Войти').click();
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
      await page.screenshot({ path: `test-results/sync/${device}-${name}-${step}.png`, fullPage: true });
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
