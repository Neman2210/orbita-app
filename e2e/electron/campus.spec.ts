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

test('мост: вход, чтение и выход', async ({ app, view, campus }) => {
  const { login, result } = await openLogin(app, view);
  expect(login.url()).toBe('https://campus.example.edu/ru/login');
  await login.fill('input', demoPassword);
  await login.click('button');
  expect(await result).toEqual({ ok: true });
  const page = await get(view, '/ru/assignments');
  expect(page).toMatchObject({ ok: true, status: 200, finalUrl: 'https://campus.example.edu/ru/assignments' });
  campus.expire();
  expect(await get(view, '/ru')).toMatchObject({ ok: true, finalUrl: 'https://campus.example.edu/ru/auth/clear?next=/login' });
});
