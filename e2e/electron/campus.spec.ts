import { type ElectronApplication, type Page } from '@playwright/test';
import { campusArgs, demoPassword, startCampus, type CampusServer } from './campusSite.ts';
import { expect, launch, test as base } from './helpers.ts';

const test = base.extend<{ campus: CampusServer }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright требует деструктуризацию
  campus: async ({}, use) => {
    const campus = await startCampus(new Date());
    await use(campus);
    await campus.close();
  },
  app: async ({ userData, campus }, use) => {
    const app = await openCampusApp(userData, campus);
    await use(app);
    await app.close().catch(() => undefined);
  },
});

/** Сертификату местного сервера верит только сессия кампуса и только внутри теста. */
async function openCampusApp(userData: string, campus: CampusServer): Promise<ElectronApplication> {
  const app = await launch(userData, campusArgs(campus));
  await app.evaluate(({ session }) => session.fromPartition('persist:campus').setCertificateVerifyProc((_request, answer) => answer(0)));
  return app;
}

async function openLogin(app: ElectronApplication, view: Page): Promise<{ login: Page; result: Promise<unknown> }> {
  const opened = app.waitForEvent('window');
  const result = view.evaluate(() => window.orbita?.campus.openLogin());
  const login = await opened;
  await login.waitForLoadState();
  return { login, result };
}

const get = (view: Page, path: string) => view.evaluate((address) => window.orbita?.campus.get(address), path);

const cookies = (app: ElectronApplication) =>
  app.evaluate(async ({ session }) => (await session.fromPartition('persist:campus').cookies.get({})).map(({ name }) => name).sort());

async function signIn(app: ElectronApplication, view: Page) {
  const opened = app.waitForEvent('window');
  await view.getByRole('button', { name: 'Войти' }).click();
  const login = await opened;
  await login.fill('input', demoPassword);
  await login.click('button');
  await expect(view.getByRole('button', { name: 'Обновить' })).toBeEnabled({ timeout: 30_000 });
}

/** Прошло больше минуты: отметки запросов стираются, приложение открывается заново. */
async function forgetRequests(view: Page) {
  await view.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('orbita');
        open.onerror = () => reject(new Error(open.error?.message));
        open.onsuccess = () => {
          const transaction = open.result.transaction('deviceSettings', 'readwrite');
          transaction.objectStore('deviceSettings').delete('campus.requests');
          transaction.oncomplete = () => {
            open.result.close();
            resolve();
          };
        };
      }),
  );
}
async function reopen(view: Page) {
  await forgetRequests(view);
  await view.reload();
  await expect(view.locator('main h1')).toBeVisible();
}

test('окно входа: без моста, скрыто в тестах, признак входа настоящий', async ({ app, view }) => {
  const { login, result } = await openLogin(app, view);
  expect(login.url()).toBe('https://campus.example.edu/ru/login');
  expect(await login.evaluate(() => [typeof window.orbita, typeof (globalThis as { require?: unknown }).require, typeof (globalThis as { process?: unknown }).process])).toEqual(['undefined', 'undefined', 'undefined']);
  const shown = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((window) => [window.isVisible(), window.getTitle()]));
  expect(shown.some(([isVisible]) => isVisible)).toBe(false);
  expect(shown.map(([, title]) => title)).toContain('Вход в кампус · campus.example.edu');

  expect(await login.evaluate(() => navigator.permissions.query({ name: 'geolocation' }).then(({ state }) => state))).toBe('denied');

  // Открытая страница без входа и неверный пароль входом не считаются.
  await login.click('#help');
  await login.waitForURL(/help/);
  await login.waitForTimeout(500);
  expect(login.isClosed()).toBe(false);
  await login.click('a');
  await login.fill('input', 'неверный');
  await login.click('button');
  await login.waitForTimeout(500);
  expect(login.isClosed()).toBe(false);

  // Второй вызов не открывает второго окна.
  const second = view.evaluate(() => window.orbita?.campus.openLogin());
  await view.waitForTimeout(300);
  expect(app.windows()).toHaveLength(2);
  await login.fill('input', demoPassword);
  await login.click('button');
  expect(await result).toEqual({ ok: true });
  expect(await second).toEqual({ ok: true });
  expect(app.windows()).toHaveLength(1);
});

test('окно входа не уходит с сайта и не открывает других', async ({ app, view }) => {
  const { login, result } = await openLogin(app, view);
  // Не click(): он ждал бы перехода, который окно запретило.
  await login.dispatchEvent('#stranger', 'click');
  await login.dispatchEvent('#window', 'click');
  await login.waitForTimeout(500);
  expect(login.url()).toBe('https://campus.example.edu/ru/login');
  expect(app.windows()).toHaveLength(2);
  const titles = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((window) => window.getTitle()));
  expect(titles).toContain('Переход на example.com запрещён · campus.example.edu');
  await login.close();
  await result;
});

test('перегруженный сайт: проверка входа повторяется, окно закрывается само', async ({ app, view, campus }) => {
  let refusals = 2;
  campus.answer = (request, response) => {
    if (request.url !== '/api/notifications/count' || refusals === 0) return false;
    refusals -= 1;
    response.writeHead(503).end();
    return true;
  };
  const { login, result } = await openLogin(app, view);
  await login.fill('input', demoPassword);
  await login.click('button');
  expect(await result).toEqual({ ok: true });
  expect(refusals).toBe(0);
  expect(app.windows()).toHaveLength(1);
});

test('страница часто меняет адрес: сайту не уходит пачка проверок, вход после этого работает', async ({ app, view, campus }) => {
  const { login, result } = await openLogin(app, view);
  await login.evaluate(() => {
    for (let step = 0; step < 50; step += 1) history.pushState(null, '', `/ru/step/${step}`);
  });
  const checks = () => campus.requests.filter((request) => request.endsWith('/api/notifications/count')).length;
  await expect.poll(checks).toBeGreaterThan(0);
  await login.waitForTimeout(1_500);
  expect(checks()).toBeLessThanOrEqual(5);
  await login.fill('input', demoPassword);
  await login.click('button');
  expect(await result).toEqual({ ok: true });
});

test('вход отправляет на чужой сайт: причина и домен вместо пустого окна', async ({ app, view, campus }) => {
  campus.answer = (request, response) => {
    if (request.url !== '/ru/login') return false;
    response.writeHead(302, { location: 'https://sso.example.com/auth?token=secret' }).end();
    return true;
  };
  await view.getByRole('link', { name: 'Кампус', exact: true }).click();
  await view.getByRole('button', { name: 'Войти' }).click();
  await expect(view.getByText('Вместо входа кампус отправил на sso.example.com.')).toBeVisible();
  await expect(view.getByText('secret')).toHaveCount(0);
  await expect.poll(() => app.windows().length).toBe(1);
});

test('повторный вход, пока закрытое окно ещё проверяется', async ({ app, view, campus }) => {
  let release: () => void = () => undefined;
  let isHeld = false;
  campus.answer = (request, response) => {
    if (request.url !== '/api/notifications/count' || isHeld) return false;
    isHeld = true;
    release = () => response.writeHead(401).end();
    return true;
  };
  const { login, result } = await openLogin(app, view);
  await login.click('#help');
  await expect.poll(() => isHeld).toBe(true);
  await login.close();
  const opened = app.waitForEvent('window');
  const second = view.evaluate(() => window.orbita?.campus.openLogin());
  release();
  expect(await result).toMatchObject({ ok: false, reason: 'cancelled' });
  const again = await opened;
  await again.waitForLoadState();
  await again.fill('input', demoPassword);
  await again.click('button');
  expect(await second).toEqual({ ok: true });
});

test('закрытое окно это отменённый вход, без сети окно не висит пустым', async ({ app, view, campus }) => {
  const { login, result } = await openLogin(app, view);
  await login.close();
  expect(await result).toMatchObject({ ok: false, reason: 'cancelled' });
  await campus.close();
  const offline = await view.evaluate(() => window.orbita?.campus.openLogin());
  expect(offline).toMatchObject({ ok: false, reason: 'failed' });
  expect(app.windows()).toHaveLength(1);
});

test('чтение: чужой адрес, лишние пути и огромная страница отклоняются', async ({ app, view, campus }) => {
  const { login, result } = await openLogin(app, view);
  await login.fill('input', demoPassword);
  await login.click('button');
  await result;
  expect(await get(view, '/ru/assignments')).toMatchObject({ ok: true, status: 200, finalUrl: 'https://campus.example.edu/ru/assignments' });

  const refused = await view.evaluate(async () => {
    const seen: string[] = [];
    for (const path of ['/api/notifications/read', '/ru/logout', '/ru/../api/x', '//example.com']) {
      seen.push(await (window.orbita?.campus.get(path) ?? Promise.resolve()).then(() => 'прошло', () => 'отклонено'));
    }
    return seen;
  });
  expect(refused).toEqual(Array(4).fill('отклонено'));

  let foreignHits = 0;
  campus.answer = (request, response) => {
    if (request.headers.host !== 'campus.example.edu') foreignHits += 1;
    if (request.url === '/ru') response.writeHead(302, { location: 'https://example.com/ru' }).end();
    else if (request.url === '/ru/grades') response.writeHead(302, { location: 'http://campus.example.edu/ru/grades' }).end();
    else if (request.url === '/ru/schedule') response.writeHead(200, { 'content-type': 'text/html' }).end(Buffer.alloc(6 * 1024 * 1024, 32));
    else if (request.url === '/ru/attendance') request.socket.destroy();
    else return false;
    return true;
  };
  expect(await get(view, '/ru')).toMatchObject({ ok: false, reason: 'denied' });
  expect(await get(view, '/ru/grades')).toMatchObject({ ok: false, reason: 'denied' });
  expect(await get(view, '/ru/schedule')).toMatchObject({ ok: false, reason: 'too-large' });
  expect(await get(view, '/ru/attendance')).toMatchObject({ ok: false, reason: 'failed' });
  expect(foreignHits).toBe(0);
  // Сайт изменила только форма входа.
  expect(campus.requests.filter((line) => !line.startsWith('GET '))).toEqual(['POST /ru/login']);

  campus.expire();
  campus.answer = () => false;
  const before = campus.requests.length;
  expect(await get(view, '/ru')).toMatchObject({ ok: true, finalUrl: 'https://campus.example.edu/ru/auth/clear?next=/login', body: '' });
  expect(campus.requests.slice(before)).toEqual(['GET /ru']);
});

test('весь путь: вход, данные, перезапуск, истёкшая сессия, смена формата, без сети, выход', async ({ userData, campus }) => {
  test.slow();
  const output: string[] = [];
  const start = async (isOnline = true) => {
    // Обычный запуск тестов имени кампуса не находит: так же выглядит пропавшая сеть.
    const app = isOnline ? await openCampusApp(userData, campus) : await launch(userData);
    app.process().stdout?.on('data', (chunk) => output.push(String(chunk)));
    app.process().stderr?.on('data', (chunk) => output.push(String(chunk)));
    const view = await app.firstWindow();
    view.on('console', (message) => output.push(`${message.type()}: ${message.text()}`));
    await expect(view.locator('main h1')).toBeVisible();
    return { app, view };
  };
  const first = await start();
  await first.view.getByRole('link', { name: 'Кампус', exact: true }).click();
  await signIn(first.app, first.view);
  await expect(first.view.getByText(/Обновлено сегодня/)).toBeVisible();
  await first.view.screenshot({ path: 'test-results/campus/electron.png' });
  expect(await cookies(first.app)).toEqual(['session', 'strict']);
  await first.app.close();

  // Сессия и данные пережили перезапуск, а сайт в ближайшие десять минут не спрашивали.
  const before = campus.requests.length;
  const { app, view } = await start();
  await view.getByRole('link', { name: 'Кампус', exact: true }).click();
  await expect(view.getByRole('region', { name: 'Сегодня', exact: true })).toBeVisible();
  await expect(view.getByText(/Обновлено сегодня/)).toBeVisible();
  await view.waitForTimeout(500);
  expect(campus.requests).toHaveLength(before);
  expect(await cookies(app)).toEqual(['session', 'strict']);

  const grades = campus.site['/ru/grades'];
  if (!grades) throw new Error('Нет страницы оценок');
  const body = grades.body;
  grades.body = '<html><body>Новый сайт</body></html>';
  await reopen(view);
  await view.getByText('Оценки', { exact: true }).click();
  await expect(view.getByText(/Сайт кампуса изменился/)).toBeVisible();
  await expect(view.getByText('Основы звёздной навигации').first()).toBeVisible();
  grades.body = body;

  campus.expire();
  await reopen(view);
  await expect(view.getByText('Сессия кампуса закончилась')).toBeVisible();
  await signIn(app, view);
  await expect(view.getByText('Сессия кампуса закончилась')).toHaveCount(0);

  await forgetRequests(view);
  await app.close();
  const offline = await start(false);
  await offline.view.getByRole('link', { name: 'Кампус', exact: true }).click();
  await expect(offline.view.getByRole('status').filter({ hasText: 'Нет сети' })).toBeVisible();
  await expect(offline.view.getByRole('heading', { name: /Понедельник/ })).toBeVisible();
  await offline.app.close();

  await leave(await start());

  const log = output.join('\n');
  for (const secret of [demoPassword, 'session=', 'strict=1', 'Ночь наблюдений', 'Лунина']) expect(log).not.toContain(secret);
  expect(output.filter((line) => /^(error|warning):/.test(line))).toEqual([]);
});

async function leave({ app, view }: { app: ElectronApplication; view: Page }) {
  await view.getByRole('link', { name: 'Настройки' }).click();
  await view.getByRole('button', { name: 'Выйти из кампуса' }).click();
  await view.getByRole('dialog').getByRole('button', { name: 'Выйти', exact: true }).click();
  await expect(view.getByText('Вход не выполнен.')).toBeVisible();
  expect(await cookies(app)).toEqual([]);
  await view.getByRole('link', { name: 'Неделя' }).click();
  await expect(view.getByText('Введение в телескопы')).toHaveCount(0);
  await app.close();
}
