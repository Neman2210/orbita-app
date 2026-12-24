import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { describeLaunched, expect, launch, test } from './helpers.ts';

const electronPath = createRequire(import.meta.url)('electron') as unknown as string;

test('открывает собранное приложение без ошибок в консоли', async ({ view, app }) => {
  const problems: string[] = [];
  view.on('console', (message) => {
    if (['error', 'warning'].includes(message.type())) problems.push(message.text());
  });
  await view.reload();
  await expect(view.locator('main h1')).toBeVisible();
  expect(new URL(view.url()).href).toBe('app://orbita/today');
  expect(await app.evaluate(({ app: main }) => main.getName())).toBe('Орбита');
  await view.screenshot({ path: 'test-results/electron-today.png' });

  await view.getByRole('link', { name: 'Настройки' }).click();
  await expect(view.getByText('Windows', { exact: true })).toBeVisible();
  await expect(view.getByText('0.1.0')).toBeVisible();
  expect(problems).toEqual([]);
});

test('страница изолирована: нет Node, мост узкий, service worker не включён', async ({ view }) => {
  const page = await view.evaluate(async () => ({
    node: typeof (globalThis as { process?: unknown; require?: unknown }).process,
    require: typeof (globalThis as { require?: unknown }).require,
    bridge: Object.keys(window.orbita ?? {}).sort(),
    platform: document.documentElement.dataset.platform,
    workers: (await navigator.serviceWorker?.getRegistrations().catch(() => []))?.length ?? 0,
  }));
  expect(page).toEqual({
    node: 'undefined',
    require: 'undefined',
    bridge: ['campus', 'desktop', 'getAppVersion', 'http', 'launcher', 'onOpenSection', 'openSection', 'secrets', 'speech'],
    platform: 'electron',
    workers: 0,
  });
});

test('CSP запрещает чужие адреса и встроенные скрипты, окно не уходит с приложения', async ({ view }) => {
  const blocked = await view.evaluate(async () => {
    // Не eval: код из evaluate() Playwright выполняет в обход CSP, а вставленный скрипт нет.
    const script = document.createElement('script');
    script.textContent = 'document.documentElement.dataset.injected = "да"';
    document.head.append(script);
    const viaFetch = await fetch('https://example.com').then(
      () => 'прошло',
      () => 'запрещено',
    );
    return { injected: document.documentElement.dataset.injected ?? 'запрещено', viaFetch };
  });
  expect(blocked).toEqual({ injected: 'запрещено', viaFetch: 'запрещено' });

  await view.evaluate(() => {
    location.href = 'https://example.com/';
  });
  await view.waitForTimeout(500);
  expect(view.url()).toContain('app://orbita/');
});

test('IPC отклоняет неверные аргументы', async ({ view }) => {
  const results = await view.evaluate(async () => {
    const bridge = window.orbita;
    if (!bridge) throw new Error('Нет моста');
    const attempt = (action: Promise<unknown>) =>
      action.then(
        () => 'прошло',
        () => 'отклонено',
      );
    return Promise.all([
      attempt(bridge.launcher.openItem('C:\\Windows\\notepad.exe')),
      attempt(bridge.launcher.openUrl('file:///C:/Windows/notepad.exe')),
      attempt(bridge.launcher.openUrl('javascript:alert(1)')),
      attempt(bridge.campus.get('https://example.com/')),
      attempt(bridge.campus.get('//example.com/')),
      attempt(bridge.campus.get('/\\example.com/')),
    ]);
  });
  expect(results).toEqual(Array<string>(6).fill('отклонено'));
});

test('данные и цвет переживают перезапуск', async ({ userData }) => {
  const first = await launch(userData);
  const page = await first.firstWindow();
  await page.getByRole('link', { name: 'Настройки' }).click();
  await page.getByText('Оранжевая', { exact: true }).click();
  await page.waitForTimeout(500);
  await first.close();

  const second = await launch(userData);
  const again = await second.firstWindow();
  await again.getByRole('link', { name: 'Настройки' }).click();
  await expect(again.getByRole('radio', { name: 'Оранжевая' })).toBeChecked();
  await second.close();
});

test('второй экземпляр сразу закрывается', async ({ view, userData }) => {
  await expect(view.locator('main h1')).toBeVisible();
  const second = spawnSync(electronPath, ['.'], {
    env: { ...process.env, ORBITA_USER_DATA: userData, ORBITA_HIDDEN: '1' },
    timeout: 15_000,
  });
  expect(second.error).toBeUndefined();
  expect(second.status).toBe(0);
  await expect(view.locator('main h1')).toBeVisible();
});

test('меню стоит по центру окна и не заходит под кнопки Windows', async ({ app, view }) => {
  for (const width of [800, 1100, 1440, 1700]) {
    await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0]?.setContentSize(size, 860), width);
    // При масштабе Windows 125% размер округляется на пару пикселей.
    await expect.poll(async () => Math.abs((await view.evaluate(() => innerWidth)) - width)).toBeLessThan(5);
    await view.waitForTimeout(300);
    const nav = await view.getByRole('navigation', { name: 'Разделы' }).boundingBox();
    const settings = await view.getByRole('link', { name: 'Настройки' }).boundingBox();
    if (!nav || !settings) throw new Error('Шапка не видна');
    // Ширина без полосы прокрутки: по ней строится страница.
    const { page, free } = await view.evaluate(() => {
      const probe = document.createElement('div');
      probe.style.width = 'env(titlebar-area-width, 100vw)';
      document.body.append(probe);
      const width = probe.offsetWidth;
      probe.remove();
      return { page: document.documentElement.clientWidth, free: width };
    });
    expect(nav.x + nav.width).toBeLessThan(settings.x);
    expect(settings.x + settings.width, `кнопки Windows при ${width}`).toBeLessThanOrEqual(free + 2);
    if (width >= 1100) expect(Math.abs(nav.x + nav.width / 2 - page / 2), `центр при ${width}`).toBeLessThanOrEqual(8);
  }
});

test('настоящий кампус из тестов недоступен ни в одной сессии', async ({ app, view }) => {
  const errors = await app.evaluate(async ({ session, net }) => {
    const url = 'https://campus.example.edu/ru';
    const attempt = (request: Promise<unknown>) =>
      request.then(
        () => 'ПРОШЛО',
        (error: Error) => error.message,
      );
    return Promise.all([
      attempt(net.fetch(url)),
      attempt(session.defaultSession.fetch(url)),
      attempt(session.fromPartition('persist:campus').fetch(url)),
    ]);
  });
  expect(errors).toEqual(Array(3).fill('net::ERR_NAME_NOT_RESOLVED'));
  await expect(view.locator('main h1')).toBeVisible();
});

test('просьба открыть раздел доходит до главного окна, чужие пути отклоняются', async ({ view }) => {
  await view.evaluate(() => window.orbita?.openSection('/notes'));
  await expect(view).toHaveTitle('Заметки · Орбита');
  const results = await view.evaluate(async () => {
    const seen: string[] = [];
    for (const path of ['//example.com', '/\\example.com', 'https://example.com', '/widget/today-date']) {
      seen.push(await (window.orbita?.openSection(path) ?? Promise.resolve()).then(() => 'прошло', () => 'отклонено'));
    }
    return seen;
  });
  expect(results).toEqual(Array(4).fill('отклонено'));
});

test('http: до местного сервера запрос не доходит, лишние заголовки отклоняются', async ({ view }) => {
  let hits = 0;
  const server = createServer((_, response) => {
    hits += 1;
    response.end('секрет');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const results = await view.evaluate(async (localPort) => {
    const seen: string[] = [];
    for (const [url, headers] of [
      [`https://127.0.0.1:${localPort}/`, {}],
      ['https://127.0.0.1/', {}],
      ['https://localhost/', {}],
      [`http://127.0.0.1:${localPort}/`, {}],
      ['https://campus.example.edu/ru', {}],
      ['https://127.0.0.1/', { Cookie: 'a=1' }],
    ] as [string, Record<string, string>][]) {
      const request = window.orbita?.http.request(crypto.randomUUID(), { url, method: 'GET', headers, timeoutMs: 3000 });
      seen.push(await (request ?? Promise.resolve(undefined)).then((result) => (result?.ok === false ? result.reason : 'прошло'), () => 'отклонено'));
    }
    return seen;
  }, port);
  server.close();
  expect(results).toEqual(['denied', 'denied', 'denied', 'denied', 'denied', 'отклонено']);
  expect(hits).toBe(0);
});

test('исчезнувшее приложение оставляет в отчёте код выхода и stderr', async ({ userData }) => {
  const app = await launch(userData);
  await app.firstWindow();
  await app.evaluate(({ app: main }) => {
    console.error('последние слова');
    setTimeout(() => main.exit(7), 300);
  });
  await app.waitForEvent('close');
  const text = describeLaunched();
  expect(text).toMatch(/закрылось в .+, само\nКод выхода: 7 \(0x7\), сигнал: нет\nstderr главного процесса:\n/);
  expect(text).toContain('последние слова');
});
