import { beforeEach, expect, test, vi } from 'vitest';
import { campusCache, externalEvents, setSetting } from '@/data';
import { setPlatformForTests, type CampusResponse, type Failure, type Platform } from '@/platform';
import { demoGet, demoSite, expiredResponse, unauthorizedResponse, type DemoProps } from './engine/testing/site';
import { readPart, readStatus, requestLog } from './state';

type Answer = CampusResponse | Failure;
const range = { from: '2000-01-01', to: '2100-12-31' };
const now = () => new Date();

let asked: string[] = [];
let answer: (path: string) => Promise<Answer>;
const openLogin = vi.fn(() => Promise.resolve({ ok: true as const }));
const logout = vi.fn(() => Promise.resolve({ ok: true as const }));

/** Каждый тест это новый запуск приложения: загрузчик и отметки в памяти заводятся заново. */
async function launchService() {
  vi.resetModules();
  const platform = await import('@/platform');
  const value = { campus: { available: true, openLogin, logout, get: (path: string) => (asked.push(path), answer(path)) } } as unknown as Platform;
  platform.setPlatformForTests(value);
  setPlatformForTests(value);
  return import('./service');
}
const serve = (change?: (props: DemoProps) => void) => {
  answer = demoGet(demoSite({ now: now() }, change));
};
/** Прошло больше шести часов: ограничения частоты уже не держат. */
const forgetRequests = () => setSetting(requestLog, {});

beforeEach(async () => {
  asked = [];
  vi.clearAllMocks();
  await campusCache.clear();
  await externalEvents.clear('campus');
  await forgetRequests();
  serve();
});

test('без входа приложение кампус не трогает', async () => {
  const service = await launchService();
  await service.refreshQuietly({ withGrades: true });
  expect(asked).toEqual([]);
});

test('после входа всё сохраняется и попадает в общие события, онлайн берётся из посещаемости', async () => {
  const service = await launchService();
  await service.signIn();
  expect(await readStatus()).toMatchObject({ problem: null, parts: { schedule: { result: 'ok' }, assignments: { result: 'ok' } } });
  const events = await externalEvents.list(range);
  expect(events.some(({ kind }) => kind === 'deadline')).toBe(true);
  expect(events.filter(({ kind, online }) => kind === 'lecture' && online)).toHaveLength(1);
  expect(events.some(({ title }) => title === 'Пересдача викторины')).toBe(false);
});

test('перезапуск не обходит десять минут, а расписание ждёт шесть часов', async () => {
  await (await launchService()).signIn();
  asked = [];
  await (await launchService()).refreshQuietly({ withGrades: true });
  expect(asked).toEqual([]);
  await forgetRequests();
  await (await launchService()).refreshQuietly();
  expect(asked).toEqual(['/api/notifications?lang=ru&limit=50', '/ru/assignments', '/ru']);
});

test('неполная страница не заменяет прежние данные и события', async () => {
  await (await launchService()).signIn();
  const before = await externalEvents.list(range);
  const site = demoSite({ now: now() }, ({ assignments, schedule }) => {
    assignments.assignments.splice(0, 5);
    schedule.sections.splice(0, 3);
  });
  answer = async (path) => {
    const page = await demoGet(site)(path);
    // Обрыв: ссылка на строку, которой в потоке нет.
    return path.startsWith('/api/') ? page : { ...page, body: page.body.replace('</body>', '<script>self.__next_f.push([1,"7fff:[\\"$7ffe\\"]\\n7ffd:{broken"])</script></body>') };
  };
  await forgetRequests();
  await (await launchService()).refreshNow();
  expect((await readStatus())?.parts.schedule).toMatchObject({ result: 'incomplete', kept: true });
  expect(await externalEvents.list(range)).toEqual(before);
  expect((await readPart('assignments'))?.data.assignments).toHaveLength(13);
});

test('смена формата оставляет сохранённое', async () => {
  await (await launchService()).signIn();
  const site = demoSite({ now: now() });
  answer = async (path) => {
    const page = await demoGet(site)(path);
    return path === '/ru/grades' ? { ...page, body: '<html><body>Новый сайт</body></html>' } : page;
  };
  await forgetRequests();
  await (await launchService()).refreshNow();
  expect((await readStatus())?.parts.grades).toMatchObject({ result: 'format-changed', kept: true });
  expect((await readPart('grades'))?.data).toHaveLength(4);
});

test('истёкшая сессия останавливает чтение, но данные остаются', async () => {
  await (await launchService()).signIn();
  answer = (path) => Promise.resolve(path.startsWith('/api/') ? unauthorizedResponse(path) : expiredResponse());
  asked = [];
  await forgetRequests();
  await (await launchService()).refreshNow();
  expect(asked).toHaveLength(1);
  expect((await readStatus())?.problem).toBe('expired');
  expect(await readPart('grades')).not.toBeNull();
});

test('«сессия закончилась», пришедшая уже после нового входа, не просит войти снова', async () => {
  const service = await launchService();
  await service.signIn();
  await forgetRequests();
  const again = await launchService();
  const fresh = demoGet(demoSite({ now: now() }));
  let release: (value: Answer) => void = () => undefined;
  let isFirst = true;
  answer = (path) => {
    if (!isFirst) return fresh(path);
    isFirst = false;
    return new Promise((resolve) => (release = resolve));
  };
  const old = again.refreshNow();
  await vi.waitFor(() => expect(isFirst).toBe(false));
  const login = again.signIn();
  await vi.waitFor(() => expect(openLogin).toHaveBeenCalledTimes(2));
  await new Promise((resolve) => setTimeout(resolve, 50));
  release(expiredResponse());
  await Promise.all([old, login]);
  expect((await readStatus())?.problem).toBeNull();
});

test('нет сети, долгий ответ и перегрузка различаются', async () => {
  await (await launchService()).signIn();
  const page = demoSite({ now: now() })['/ru'];
  if (!page) throw new Error('Нет страницы');
  const cases: [Answer, string][] = [
    [{ ok: false, reason: 'offline', message: '' }, 'offline'],
    [{ ok: false, reason: 'timeout', message: '' }, 'timeout'],
    [{ ...page, status: 503 }, 'overloaded'],
    [{ ...page, status: 500 }, 'server-error'],
  ];
  for (const [response, problem] of cases) {
    answer = () => Promise.resolve(response);
    await forgetRequests();
    await (await launchService()).refreshNow();
    expect((await readStatus())?.problem).toBe(problem);
  }
});

test('выход очищает всё, а ответ, пришедший после него, не сохраняется', async () => {
  const service = await launchService();
  let release: () => void = () => undefined;
  const site = demoGet(demoSite({ now: now() }));
  answer = (path) => (path === '/ru/assignments' ? new Promise((resolve) => (release = () => void site(path).then(resolve))) : site(path));
  const login = service.signIn();
  await vi.waitFor(() => expect(asked).toContain('/ru/assignments'));
  await service.signOut();
  release();
  await login;
  expect(logout).toHaveBeenCalledOnce();
  expect(await readStatus()).toBeNull();
  expect(await readPart('notifications')).toBeNull();
  expect(await externalEvents.list(range)).toEqual([]);
});
