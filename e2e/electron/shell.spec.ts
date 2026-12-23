import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { expect, launch, test } from './helpers.ts';

const electronPath = createRequire(import.meta.url)('electron') as unknown as string;

test('открывает собранное приложение без ошибок в консоли', async ({ window, app }) => {
  const problems: string[] = [];
  window.on('console', (message) => {
    if (['error', 'warning'].includes(message.type())) problems.push(message.text());
  });
  await window.reload();
  await expect(window.locator('main h1')).toBeVisible();
  expect(new URL(window.url()).href).toBe('app://orbita/today');
  expect(await app.evaluate(({ app: main }) => main.getName())).toBe('Орбита');
  await window.screenshot({ path: 'test-results/electron-today.png' });

  await window.getByRole('link', { name: 'Настройки' }).click();
  await expect(window.getByText('Windows', { exact: true })).toBeVisible();
  await expect(window.getByText('0.1.0')).toBeVisible();
  expect(problems).toEqual([]);
});

test('страница изолирована: нет Node, мост узкий, service worker не включён', async ({ window }) => {
  const page = await window.evaluate(async () => ({
    node: typeof (globalThis as { process?: unknown; require?: unknown }).process,
    require: typeof (globalThis as { require?: unknown }).require,
    bridge: Object.keys(window.orbita ?? {}).sort(),
    platform: document.documentElement.dataset.platform,
    workers: (await navigator.serviceWorker?.getRegistrations().catch(() => []))?.length ?? 0,
  }));
  expect(page).toEqual({
    node: 'undefined',
    require: 'undefined',
    bridge: ['campus', 'desktop', 'getAppVersion', 'launcher', 'secrets'],
    platform: 'electron',
    workers: 0,
  });
});

test('CSP запрещает чужие адреса и встроенные скрипты, окно не уходит с приложения', async ({ window }) => {
  const blocked = await window.evaluate(async () => {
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

  await window.evaluate(() => {
    location.href = 'https://example.com/';
  });
  await window.waitForTimeout(500);
  expect(window.url()).toContain('app://orbita/');
});

test('IPC отклоняет неверные аргументы', async ({ window }) => {
  const results = await window.evaluate(async () => {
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
      attempt(bridge.campus.get('/ru/assignments')),
    ]);
  });
  expect(results).toEqual([...Array<string>(6).fill('отклонено'), 'прошло']);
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

test('второй экземпляр сразу закрывается', async ({ window, userData }) => {
  await expect(window.locator('main h1')).toBeVisible();
  const second = spawnSync(electronPath, ['.'], {
    env: { ...process.env, ORBITA_USER_DATA: userData },
    timeout: 15_000,
  });
  expect(second.error).toBeUndefined();
  expect(second.status).toBe(0);
  await expect(window.locator('main h1')).toBeVisible();
});
