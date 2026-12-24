import type { Page } from '@playwright/test';
import { FakeCampus, demoNow } from './campusBridge.ts';
import { expect, expectNoSideScroll, goTo, isPhone, openApp, sections, test } from './helpers.ts';

/**
 * Та же страница, что внутри приложения для iPhone, только мост Capacitor поддельный: нативную часть без Mac
 * запустить нельзя. Проверяется всё на стороне страницы и то, что она не лезет под вырез и полоску «Домой».
 */
const insets = { top: 59, bottom: 34 };
const methods = [
  'open', 'secretsAvailable', 'secretGet', 'secretSet', 'secretDelete',
  'campusLogin', 'campusGet', 'campusLogout', 'httpRequest', 'httpCancel',
];

class FakePhone {
  readonly campus = new FakeCampus();
  readonly keychain = new Map<string, string>();
  readonly opened: string[] = [];
  readonly requests: string[] = [];
  hasTelegram = false;

  async call(plugin: string, method: string, options: Record<string, string> = {}): Promise<unknown> {
    const { key = '', value = '', url = '', path = '' } = options;
    if (plugin === 'App') return { name: 'Орбита', id: 'app.orbita.mobile', version: '1.2.3', build: '7' };
    switch (method) {
      case 'open':
        if (url.startsWith('tg:') && !this.hasTelegram) return { ok: false, code: 'not-installed' };
        this.opened.push(url);
        return { ok: true };
      case 'secretsAvailable':
        return { value: true };
      case 'secretGet':
        return { value: this.keychain.get(key) ?? null };
      case 'secretSet':
        this.keychain.set(key, value);
        return {};
      case 'secretDelete':
        this.keychain.delete(key);
        return {};
      case 'campusLogin':
        return this.campus.call('login');
      case 'campusLogout':
        return this.campus.call('logout');
      case 'campusGet': {
        const answer = (await this.campus.call('get', path)) as { ok: boolean; reason?: string };
        return answer.ok ? answer : { ok: false, code: answer.reason };
      }
      case 'httpRequest':
        this.requests.push(url);
        return { ok: false, code: 'offline' };
      default:
        return {};
    }
  }
}

async function usePhone(page: Page): Promise<FakePhone> {
  const phone = new FakePhone();
  await page.clock.setFixedTime(demoNow);
  await page.exposeFunction('demoPhone', (plugin: string, method: string, options?: Record<string, string>) =>
    phone.call(plugin, method, options),
  );
  await page.addInitScript((names) => {
    const promise = (names: string[]) => names.map((name) => ({ name, rtype: 'promise' }));
    Object.assign(window, {
      CapacitorCustomPlatform: { name: 'ios' },
      Capacitor: {
        isNativePlatform: () => true,
        PluginHeaders: [
          { name: 'Orbita', methods: promise(names) },
          { name: 'App', methods: promise(['getInfo']) },
        ],
        nativePromise: (window as unknown as { demoPhone: unknown }).demoPhone,
      },
    });
  }, methods);
  const devtools = await page.context().newCDPSession(page);
  await devtools.send('Emulation.setSafeAreaInsetsOverride', { insets });
  return phone;
}

test.beforeEach(({ page }) => {
  test.skip(!isPhone(page), 'Приложение для iPhone не бывает шириной с ПК');
});

test('безопасные зоны: содержимое не под вырезом, меню не под полоской «Домой»', async ({ page }, info) => {
  await usePhone(page);
  await openApp(page);
  expect(await page.evaluate(() => document.documentElement.dataset.platform)).toBe('ios');
  for (const { title, path } of sections) {
    if (path !== '/today') await goTo(page, title);
    const heading = page.locator('main').getByRole('heading', { level: 1, name: path === '/today' ? /./ : title });
    // Заголовок вкладки меняется раньше, чем рисуется раздел: в этот миг измерять ещё нечего.
    await expect.poll(async () => (await heading.boundingBox())?.y ?? 0, title).toBeGreaterThanOrEqual(insets.top);
    const menu = await page.getByRole('button', { name: 'Ещё' }).boundingBox();
    expect((menu?.y ?? 0) + (menu?.height ?? 0), title).toBeLessThanOrEqual((page.viewportSize()?.height ?? 0) - insets.bottom);
    await expectNoSideScroll(page);
    await page.screenshot({ path: info.outputPath(`${path.slice(1)}.png`) });
  }
});

test('кампус: вход, данные и выход через нативную часть', async ({ page }, info) => {
  const phone = await usePhone(page);
  await openApp(page, '/campus');
  expect(phone.campus.asked).toEqual([]);
  await page.getByRole('button', { name: 'Войти' }).click();
  await expect(page.getByRole('region', { name: 'Идёт сейчас' })).toContainText('Введение в телескопы');
  await page.screenshot({ path: info.outputPath('campus-in.png') });

  phone.campus.failure = { ok: false, reason: 'offline', message: '' };
  await page.clock.setFixedTime(new Date(demoNow.getTime() + 120_000));
  await page.getByRole('button', { name: 'Обновить' }).click();
  await expect(page.getByText('Нет сети')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Идёт сейчас' })).toContainText('Введение в телескопы');
});

test('запуск: ссылки уходят системе, про ненайденный Telegram сказано прямо', async ({ page }) => {
  const phone = await usePhone(page);
  await openApp(page, '/launcher');
  await page.getByRole('button', { name: /^Claude/ }).first().click();
  await expect.poll(() => phone.opened).toEqual(['https://claude.ai/new']);
  await page.getByRole('button', { name: /^Telegram/ }).first().click();
  await expect(page.getByText('Приложение не установлено на этом iPhone.')).toBeVisible();
  phone.hasTelegram = true;
  await page.getByRole('button', { name: /^Telegram/ }).first().click();
  await expect.poll(() => phone.opened).toEqual(['https://claude.ai/new', 'tg://']);
});

test('настройки: версия приложения и платформа', async ({ page }) => {
  await usePhone(page);
  await openApp(page, '/settings');
  await expect(page.getByText('1.2.3')).toBeVisible();
  await expect(page.getByText('iPhone', { exact: true })).toBeVisible();
});
