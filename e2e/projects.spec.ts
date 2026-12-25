import AxeBuilder from '@axe-core/playwright';
import type { ConsoleMessage, Page } from '@playwright/test';
import {
  demoApi, githubBadKey, githubLimit, githubMissing, githubRepo, youtubeBadKey, youtubeHidden, youtubeNothing, youtubeQuota,
  type DemoApi,
} from '../src/features/projects/testing/answers.ts';
import { addDays, toIsoDate } from '../src/lib/date.ts';
import { expect, expectNoSideScroll, goTo, isPhone, openApp, reloadOffline, test } from './helpers.ts';

/** Общий запрет: ни одно имя, кроме своего сервера, не находится, даже если тест забыл подменить ответы. */
test.use({ launchOptions: { args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost'] } });

const shots = 'test-results/projects-screen';
const device = (page: Page) => (isPhone(page) ? '390' : '1440');
/** Выдуманные ключи: по ним тест ищет утечку. */
const secrets = { github: 'demo-github-token-1a2b3c4d5e', youtube: 'demo-youtube-key-6f7g8h9i0j' };

/** Ни один запрос не уходит в интернет: на оба API отвечает тест, остальное обрывается. */
async function withApi(page: Page, initial: DemoApi = demoApi()) {
  const net = { api: initial, asked: [] as { url: string; headers: Record<string, string> }[] };
  await page.context().route(/^https:/, async (route) => {
    const request = route.request();
    net.asked.push({ url: request.url(), headers: await request.allHeaders() });
    const reply = Object.entries(net.api).find(([part]) => request.url().includes(part))?.[1];
    if (!reply) return route.abort();
    return route.fulfill({
      status: reply.status ?? 200,
      contentType: 'application/json',
      headers: {
        'access-control-allow-origin': '*',
        'access-control-expose-headers': 'Retry-After, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset',
        ...reply.headers,
      },
      body: typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body),
    });
  });
  return net;
}

type Row = Record<string, unknown>;
/** Все таблицы базы как есть. */
const dump = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<Record<string, Record<string, unknown>[]>>((resolve, reject) => {
        const open = indexedDB.open('orbita');
        open.onerror = () => reject(new Error(open.error?.message));
        open.onsuccess = () => {
          const names = [...open.result.objectStoreNames];
          const transaction = open.result.transaction(names);
          const found = names.map((name) => [name, transaction.objectStore(name).getAll()] as const);
          transaction.oncomplete = () => {
            open.result.close();
            resolve(Object.fromEntries(found.map(([name, all]) => [name, all.result as Record<string, unknown>[]])));
          };
        };
      }),
  );
const put = (page: Page, table: string, rows: Row[]) =>
  page.evaluate(
    ([name, records]) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('orbita');
        open.onsuccess = () => {
          const transaction = open.result.transaction(name, 'readwrite');
          records.forEach((record) => transaction.objectStore(name).put(record));
          transaction.oncomplete = () => {
            open.result.close();
            resolve();
          };
          transaction.onerror = () => reject(new Error(transaction.error?.message));
        };
      }),
    [table, rows] as const,
  );
const snapshots = async (page: Page) => (await dump(page)).metricSnapshots ?? [];

const uuid = (index: number) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
const base = { createdAt: 1, updatedAt: 1, deletedAt: null, deviceId: 'test' };
const today = () => toIsoDate(new Date());
const repo = 'sputnik-lab/antenna';

/** Проект и история за прошлые дни. С 12-го по 9-й день назад приложение не открывали. */
async function seed(page: Page, sources = ['github', 'youtube'], count = 1) {
  const projects = Array.from({ length: count }, (_, index) => ({
    ...base,
    id: uuid(index + 1),
    title: ['Антенна', 'Орбитальный трекер', 'Канал о спутниках'][index] ?? `Проект ${index}`,
    description: index === 0 ? 'Ловим сигнал со спутника дома' : '',
    status: 'active',
    color: [null, 'cyan', 'pink'][index] ?? null,
    icon: null,
    links: index === 0 ? [{ title: 'Макет', url: 'https://example.com/design' }] : [],
    sources: sources.map((type) => ({ type, ref: type === 'github' ? repo : '@orbital-demo' })),
    order: index,
  }));
  const days = Array.from({ length: 40 }, (_, index) => index + 1).filter((day) => day < 9 || day > 12);
  const metrics = [
    ['github', 'stars', (day: number) => 128 - Math.round(day * 0.9) + (day % 5)],
    ['github', 'forks', (day: number) => 14 - Math.floor(day / 12)],
    ['youtube', 'subscribers', (day: number) => 1240 - Math.ceil(day / 4) * 10],
    ['youtube', 'views', (day: number) => 48_210 - day * 640],
  ] as const;
  const rows = projects.flatMap(({ id: projectId }, project) =>
    metrics.flatMap(([source, metric, value], line) =>
      days.map((day) => ({
        ...base,
        id: uuid(100_000 * (project + 1) + 1000 * line + day),
        projectId,
        source,
        ref: source === 'github' ? repo : '@orbital-demo',
        metric,
        date: addDays(today(), -day),
        value: value(day),
      })),
    ),
  );
  await put(page, 'projects', projects);
  await put(page, 'metricSnapshots', rows);
}

/** Снимает паузы между обращениями, чтобы не ждать минуту или конца лимита. */
async function forgetTimes(page: Page) {
  const row = (await dump(page)).deviceSettings?.find(({ key }) => key === 'projects.cache');
  const value = row?.value as { sources: Record<string, Row> } | undefined;
  if (!value) return;
  for (const state of Object.values(value.sources)) Object.assign(state, { attemptAt: 0, error: null });
  await put(page, 'deviceSettings', [{ key: 'projects.cache', value: { ...value, pauses: {} } }]);
}

const source = (page: Page, name: 'github' | 'youtube') => page.locator(`main [data-source="${name}"]`).first();
const metric = (page: Page, name: string) => page.locator(`main [data-metric="${name}"]`).first();
const refresh = (page: Page) => page.getByRole('button', { name: 'Обновить', exact: true });
/** Открывает раздел с историей и уже полученными цифрами. */
async function openSeeded(page: Page, sources?: string[], count?: number) {
  // В окне виджета фоновых обновлений нет: ни один запрос не начнётся раньше, чем раздел откроется с данными.
  await page.goto('/widget/projects-stats');
  await expect(page.getByText('Проектов пока нет')).toBeVisible();
  await seed(page, sources, count);
  await openApp(page, '/projects');
  await expect(source(page, 'github')).toContainText(/Обновлено в/);
}
async function enterKey(page: Page, name: 'github' | 'youtube') {
  await page.getByRole('dialog').getByLabel(/^Ключ/).fill(secrets[name]);
  await page.getByRole('dialog').getByRole('button', { name: /Сохранить|Заменить/ }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}
const check = async (page: Page, name: string) => {
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect({ name, violations: violations.map(({ id, nodes }) => [id, nodes[0]?.html]) }).toEqual({ name, violations: [] });
};

test('от пустого раздела до цифр: проект по ссылке, ключ YouTube, ключ нигде не остаётся', async ({ page }) => {
  const net = await withApi(page);
  const said: string[] = [];
  page.on('console', (message: ConsoleMessage) => said.push(message.text()));
  await openApp(page, '/projects');
  await expect(page.getByText('Проектов пока нет')).toBeVisible();
  await page.screenshot({ path: `${shots}/empty-${device(page)}.png` });
  expect(net.asked).toEqual([]);

  await page.getByRole('button', { name: 'Создать проект' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Сохранить' }).click();
  await expect(dialog.getByText('Назови проект')).toBeVisible();
  await dialog.getByLabel('Название').fill('Антенна');
  const field = dialog.getByLabel('Репозиторий или канал');
  await field.fill('https://youtu.be/demoVid0001');
  await field.press('Enter');
  await expect(dialog.getByText(/Нужна ссылка на сам канал/)).toBeVisible();
  await field.fill('https://github.com/Sputnik-Lab/Antenna');
  await field.press('Enter');
  await expect(dialog.getByRole('listitem').filter({ hasText: repo })).toBeVisible();
  // Набранное без кнопки «Добавить» тоже сохраняется.
  await field.fill('@orbital-demo');
  await page.screenshot({ path: `${shots}/dialog-${device(page)}.png` });
  await dialog.getByRole('button', { name: 'Сохранить' }).click();

  await expect(metric(page, 'stars')).toContainText('128');
  await expect(source(page, 'github').getByRole('link', { name: /Релиз Антенна v1\.4\.0/ })).toBeVisible();
  await expect(source(page, 'youtube')).toHaveAttribute('data-state', 'nokey');
  expect(net.asked.some(({ url }) => url.includes('googleapis'))).toBe(false);

  await source(page, 'youtube').getByRole('button', { name: 'Ввести ключ' }).click();
  await expect(page.getByRole('dialog').getByLabel(/^Ключ/)).toHaveAttribute('type', 'password');
  await enterKey(page, 'youtube');
  await expect(metric(page, 'subscribers')).toContainText('1\u00a0240');
  await expect(source(page, 'youtube').getByRole('link', { name: /Как ловить сигнал дома/ })).toBeVisible();

  await goTo(page, 'Настройки');
  await page.getByLabel('Ключ GitHub').fill(secrets.github);
  await page.locator('form').filter({ has: page.getByLabel('Ключ GitHub') }).getByRole('button', { name: 'Сохранить' }).click();
  await expect(page.getByRole('button', { name: 'Удалить ключ GitHub' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Ключ GitHub' })).toHaveValue('');
  await expect.poll(() => net.asked.filter(({ headers }) => headers.authorization === `Bearer ${secrets.github}`).length).toBe(3);
  expect(net.asked.some(({ headers }) => headers['x-goog-api-key'] === secrets.youtube)).toBe(true);

  await goTo(page, 'Проекты');
  await expect(metric(page, 'stars')).toContainText('128');
  const places = {
    база: JSON.stringify(await dump(page)),
    адреса: JSON.stringify(net.asked.map(({ url }) => url)) + page.url(),
    консоль: said.join('\n'),
    хранилища: await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie])),
    страница: await page.content(),
    кеш: await page.evaluate(async () => {
      const names = await caches.keys();
      const urls = await Promise.all(names.map(async (name) => (await (await caches.open(name)).keys()).map(({ url }) => url)));
      return JSON.stringify(urls);
    }),
  };
  expect(places.база).toContain(repo);
  for (const [place, text] of Object.entries(places)) {
    for (const secret of Object.values(secrets)) expect(text.includes(secret), place).toBe(false);
  }

  // Удалённый ключ: источник честно не подключён, прежние цифры на месте.
  await goTo(page, 'Настройки');
  await page.getByRole('button', { name: 'Удалить ключ YouTube' }).click();
  await expect(page.getByRole('button', { name: 'Удалить ключ YouTube' })).toHaveCount(0);
  await goTo(page, 'Проекты');
  await expect(source(page, 'youtube')).toHaveAttribute('data-state', 'nokey');
  await expect(metric(page, 'subscribers')).toContainText('1\u00a0240');
});

test('повторное обновление за день не дублирует снимки, обновлять можно раз в минуту', async ({ page }) => {
  const net = await withApi(page);
  await openSeeded(page, ['github']);
  const count = (await snapshots(page)).length;
  await refresh(page).click();
  await expect(page.getByText(/обновлять можно раз в минуту/)).toBeVisible();
  expect(net.asked).toHaveLength(3);

  net.api = { ...demoApi(), 'api.github.com/repos/sputnik-lab/antenna': githubRepo(135) };
  await forgetTimes(page);
  await refresh(page).click();
  await expect(metric(page, 'stars')).toContainText('135');
  await expect.poll(async () => (await snapshots(page)).filter(({ metric: id, date }) => id === 'stars' && date === today()).map(({ value }) => value)).toEqual([135]);
  expect(await snapshots(page)).toHaveLength(count);
});

test.describe('отказы', () => {
  // Браузер сам пишет в консоль об ответах 4xx. В тексте только адрес и код.
  test.use({ ignoredErrors: [/^Failed to load resource: the server responded with a status of 4\d\d/] });

  test('каждое состояние названо, прежние цифры и время видны', async ({ page }) => {
    test.slow();
    const net = await withApi(page);
    await openSeeded(page);
    await source(page, 'youtube').getByRole('button', { name: 'Ввести ключ' }).click();
    await enterKey(page, 'youtube');
    await expect(metric(page, 'subscribers')).toContainText('1\u00a0240');

    const github = 'api.github.com/repos/sputnik-lab/antenna';
    const youtube = '/youtube/v3/channels';
    const cases = [
      { name: 'key', api: { [github]: githubBadKey, [youtube]: youtubeBadKey }, text: ['Ключ не подошёл', 'Ключ не подошёл'] },
      { name: 'missing', api: { [github]: githubMissing, [youtube]: youtubeNothing }, text: ['Не найдено или нет доступа', 'Не найдено или нет доступа'] },
      { name: 'limit', api: { [github]: githubLimit(Date.now() + 1_500_000), [youtube]: youtubeQuota }, text: [/Попробуй снова .*\d\d:\d\d/, /Попробуй снова .*\d\d:\d\d/] },
      { name: 'failed', api: { [github]: { body: 'не JSON' }, [youtube]: { body: '[]' } }, text: ['GitHub ответил ошибкой', 'YouTube ответил ошибкой'] },
      { name: 'offline', api: null, text: ['Нет связи с GitHub', 'Нет связи с YouTube'] },
    ];
    for (const { name, api, text } of cases) {
      await forgetTimes(page);
      if (api) net.api = api;
      else await page.context().setOffline(true);
      await refresh(page).click();
      await expect(source(page, 'github')).toHaveAttribute('data-state', name);
      await expect(source(page, 'youtube')).toHaveAttribute('data-state', name);
      await expect(source(page, 'github')).toContainText(text[0] ?? '');
      await expect(source(page, 'youtube')).toContainText(text[1] ?? '');
      await expect(source(page, 'github')).toContainText(/Обновлено в \d\d:\d\d/);
      await expect(metric(page, 'stars')).toContainText('128');
      await expect(metric(page, 'subscribers')).toContainText('1\u00a0240');
      await page.screenshot({ path: `${shots}/state-${name}-${device(page)}.png`, fullPage: true });
      await check(page, name);
    }

    // Сеть вернулась: один источник отвечает, второй нет, и это им не мешает.
    net.api = { ...demoApi(), [github]: githubRepo(141), [youtube]: youtubeBadKey };
    await page.context().setOffline(false);
    await expect(metric(page, 'stars')).toContainText('141', { timeout: 10_000 });
    await expect(source(page, 'github')).toHaveAttribute('data-state', 'ok');
    await expect(source(page, 'youtube')).toHaveAttribute('data-state', 'key');
  });
});

test('без сети после перезагрузки видны цифры, график, время и последние события', async ({ page }) => {
  const net = await withApi(page);
  await openSeeded(page, ['github']);
  const before = net.asked.length;
  await reloadOffline(page);
  await expect(metric(page, 'stars')).toContainText('128');
  await expect(source(page, 'github')).toContainText(/Обновлено в/);
  await expect(source(page, 'github').getByRole('link', { name: /Коммит/ })).toBeVisible();
  await expect(page.getByRole('group', { name: /Звёзды, график/ })).toBeVisible();
  expect(net.asked).toHaveLength(before);
});

test('график: период, пропуск, значение с клавиатуры, таблица, скрытые подписчики', async ({ page }) => {
  const net = await withApi(page);
  net.api = { ...demoApi(), '/youtube/v3/channels': youtubeHidden };
  await openSeeded(page);
  const plot = page.getByRole('group', { name: /Звёзды, график/ });
  // Перерыв в днях: две сплошные линии и пунктир между ними, а не падение до нуля.
  await expect(source(page, 'github').getByText('Пунктир: дни, за которые цифр нет.')).toBeVisible();
  await expect(plot.locator('polyline')).toHaveCount(3);
  await plot.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(plot).toContainText('128 ');
  await page.keyboard.press('Home');
  await expect(plot).not.toContainText('128 ');
  await page.getByRole('radiogroup', { name: 'Период графиков' }).getByText('Неделя').click();
  await expect(plot.locator('polyline')).toHaveCount(1);
  await source(page, 'github').getByText('Значения таблицей').click();
  await expect(source(page, 'github').locator('tbody tr')).toHaveCount(7);
  await page.reload();
  await expect(page.getByRole('radio', { name: 'Неделя' })).toBeChecked();

  await source(page, 'youtube').getByRole('button', { name: 'Ввести ключ' }).click();
  await enterKey(page, 'youtube');
  await expect(metric(page, 'subscribers')).toContainText('скрыто');
  await expect(metric(page, 'views')).toContainText('48,2');
  expect((await snapshots(page)).some(({ metric: id, date }) => id === 'subscribers' && date === today())).toBe(false);
});

test('правка, порядок, удаление с последствием и отменой', async ({ page }) => {
  await withApi(page);
  await openSeeded(page, ['github'], 2);
  const titles = () => page.locator('main article h2').allTextContents();
  const act = async (title: string, item: string) => {
    await page.getByRole('button', { name: `Действия с проектом: ${title}` }).click();
    await page.getByRole('menuitem', { name: item }).click();
  };
  await act('Орбитальный трекер', 'Выше');
  await expect.poll(titles).toEqual(['Орбитальный трекер', 'Антенна']);

  await act('Антенна', 'Изменить');
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Название').fill('Антенна 2');
  await dialog.getByText('На паузе', { exact: true }).click();
  await dialog.getByLabel('Адрес').fill('javascript:alert(1)');
  await dialog.getByRole('button', { name: 'Сохранить' }).click();
  await expect(dialog.getByText('Адрес не похож на ссылку')).toBeVisible();
  await dialog.getByLabel('Адрес').fill('example.com/plan');
  await dialog.getByLabel('Подпись').fill('План');
  await dialog.getByRole('button', { name: 'Сохранить' }).click();
  const card = page.getByRole('article', { name: 'Антенна 2' });
  await expect(card).toContainText('На паузе');
  await expect(card.getByRole('link', { name: 'План' })).toHaveAttribute('href', 'https://example.com/plan');

  const count = (await snapshots(page)).filter(({ deletedAt }) => deletedAt === null).length;
  await act('Антенна 2', 'Удалить');
  await expect(dialog.getByText(/вместе с историей цифр за 37 дней/)).toBeVisible();
  await page.screenshot({ path: `${shots}/remove-${device(page)}.png` });
  await dialog.getByRole('button', { name: 'Удалить' }).click();
  await expect.poll(titles).toEqual(['Орбитальный трекер']);
  // Кнопка меню удалённого проекта исчезла: фокус у соседнего, а не в начале страницы.
  await expect(page.getByRole('button', { name: 'Действия с проектом: Орбитальный трекер' })).toBeFocused();
  expect((await snapshots(page)).filter(({ deletedAt }) => deletedAt === null).length).toBeLessThan(count);
  await page.getByRole('button', { name: 'Вернуть' }).click();
  await expect.poll(titles).toEqual(['Орбитальный трекер', 'Антенна 2']);
  await expect.poll(async () => (await snapshots(page)).filter(({ deletedAt }) => deletedAt === null).length).toBe(count);
});

test('доступность, зоны касания и вид в трёх палитрах', async ({ page }) => {
  test.slow();
  await withApi(page);
  await openSeeded(page, undefined, 2);
  await check(page, 'раздел');
  await expectNoSideScroll(page);
  if (isPhone(page)) {
    const small = () =>
      page.locator(':is(main, dialog) :is(a, button, summary, input:not(.visually-hidden), label:has(input[type="radio"]))').evaluateAll((targets): string[] =>
        targets.flatMap((target) => {
          target.scrollIntoView({ block: 'center' });
          const box = target.getBoundingClientRect();
          const after = getComputedStyle(target, '::after');
          const extra = after.position === 'absolute' ? parseFloat(after.height) || 0 : 0;
          return box.width > 0 && Math.max(box.height, extra) < 43.5 ? [`${target.textContent || target.getAttribute('aria-label')}: ${box.height}`] : [];
        }),
      );
    expect(await small()).toEqual([]);
    await page.setViewportSize({ width: 360, height: 780 });
    await expectNoSideScroll(page);
    await page.setViewportSize({ width: 390, height: 844 });
  }
  await page.getByRole('button', { name: 'Проект', exact: true }).click();
  await check(page, 'окно проекта');
  await page.keyboard.press('Escape');
  await source(page, 'youtube').getByRole('button', { name: 'Ввести ключ' }).click();
  await check(page, 'окно ключа');
  await page.screenshot({ path: `${shots}/key-${device(page)}.png` });
  await enterKey(page, 'youtube');
  await expect(metric(page, 'subscribers')).toContainText('1\u00a0240');

  for (const [name, title] of [['green', 'Зелёная'], ['red', 'Красная'], ['cyan', 'Сине-голубая']] as const) {
    await goTo(page, 'Настройки');
    await page.getByText(title, { exact: true }).click();
    if (name === 'green') {
      await check(page, 'настройки');
      await page.locator('section').filter({ has: page.getByLabel('Ключ GitHub') }).screenshot({ path: `${shots}/settings-${device(page)}.png` });
    }
    await goTo(page, 'Проекты');
    await expect(metric(page, 'stars')).toContainText('128');
    await page.screenshot({ path: `${shots}/page-${name}-${device(page)}.png`, fullPage: true });
    await goTo(page, 'Сегодня');
    const widget = page.locator('[data-widget="projects-stats"]');
    await expect(widget).toContainText('Антенна');
    await widget.screenshot({ path: `${shots}/today-${name}-${device(page)}.png` });
  }
});

test('виджет во всех размерах и отдельным окном', async ({ page }) => {
  await withApi(page);
  await openSeeded(page, undefined, 3);
  const name = device(page);
  const sizes: Record<string, readonly [number, number]> = isPhone(page)
    ? { S: [171, 176], M: [358, 270], L: [358, 364], XL: [358, 552] }
    : { S: [240, 190], M: [360, 280], L: [460, 460], XL: [760, 420] };
  for (const [size, [width, height]] of Object.entries(sizes)) {
    await page.setViewportSize({ width, height });
    await page.goto(`/widget/projects-stats?size=${size}`);
    const first = page.locator('main li').first();
    await expect(first).toContainText('128');
    // Во всех размерах, кроме маленького, видны все цифры источника.
    await expect(first.getByText('форки')).toBeVisible({ visible: size !== 'S' });
    await expect(first.getByText('issues и PR')).toBeVisible({ visible: size !== 'S' });
    const spill = await page.locator('main > section').evaluate((card) => {
      const outer = card.getBoundingClientRect();
      const list = card.querySelector('ul')?.getBoundingClientRect() ?? outer;
      return [...card.querySelectorAll('li *')].filter((element) => {
        const box = element.getBoundingClientRect();
        // Строки, которым не хватило места, FitList уводит за край целиком.
        return box.left < list.right && box.width > 0 && (box.right > outer.right + 0.5 || box.bottom > outer.bottom + 0.5);
      }).length;
    });
    await page.screenshot({ path: `${shots}/widget-${size}-${name}.png` });
    expect(spill).toBe(0);
    await check(page, `виджет ${size}`);
  }
});

test('виджет: крупные цифры YouTube и текст ошибки не обрезаны', async ({ page }) => {
  await withApi(page);
  await openSeeded(page, undefined, 2);
  const [first, second] = (await dump(page)).projects ?? [];
  const own = (ref: string) => ({ sources: [{ type: 'youtube', ref }] });
  await put(page, 'projects', [{ ...first, ...own('@orbital-demo') }, { ...second, ...own('@quiet') }]);
  const state = (error: string | null, values: Record<string, number>) => ({
    name: 'Канал', url: 'https://www.youtube.com/@x', values, hidden: [], items: [], fetchedAt: Date.now(), attemptAt: Date.now(),
    error: error && { kind: error, retryAt: null },
  });
  const show = (subscribers: number, views: number) =>
    put(page, 'deviceSettings', [{ key: 'projects.cache', value: { pauses: {}, sources: {
      'youtube:@orbital-demo': state(null, { subscribers, views, videos: 1234 }), 'youtube:@quiet': state('key', { subscribers, views, videos: 7 }),
    } } }]);
  for (const [subscribers, views] of [[18, 420], [47_600, 1_234_567], [1_200_000_000, 47_600_000_000]] as const) {
    await show(subscribers, views);
    for (const [size, width, height] of [['M', 364, 298], ['M', 358, 270], ['M', 288, 270], ['L', 490, 402], ['XL', 742, 402]] as const) {
      await page.setViewportSize({ width, height });
      await page.goto(`/widget/projects-stats?size=${size}`);
      const rows = page.locator('main li');
      await expect(rows).toHaveCount(2);
      const cut = await rows.evaluateAll((items) =>
        items.flatMap((row) => {
          const shown = [...row.querySelectorAll<HTMLElement>('strong, span')].filter((one) => one.children.length === 0 && one.getBoundingClientRect().width > 1);
          const boxes = [...row.querySelectorAll('strong')].map((one) => {
            const range = document.createRange();
            range.selectNodeContents(one);
            return range.getBoundingClientRect();
          }).filter(({ width: own }) => own > 0).sort((a, b) => a.left - b.left);
          const right = row.getBoundingClientRect().right;
          return [
            ...boxes.filter((box, index) => box.right > (boxes[index + 1]?.left ?? right + 1) - 1).map(() => `цифры: ${row.textContent}`),
            ...(row.hasAttribute('data-trouble') ? shown.filter((one) => one.scrollWidth > one.clientWidth + 1 && one.closest('[class*=trouble]')).map((one) => `ошибка: ${one.textContent}`) : []),
          ];
        }),
      );
      await page.screenshot({ path: `${shots}/big-${subscribers}-${size}-${width}-${device(page)}.png` });
      expect({ size, width, subscribers, cut }).toEqual({ size, width, subscribers, cut: [] });
    }
  }
});

test('палец отпустили, значение на графике осталось, касание мимо его убирает', async ({ page }) => {
  test.skip(!isPhone(page), 'Только касание');
  await withApi(page);
  await openSeeded(page, ['github']);
  const plot = page.getByRole('group', { name: /Звёзды, график/ });
  await plot.scrollIntoViewIfNeeded();
  await plot.tap();
  await page.waitForTimeout(300);
  await expect(plot.locator('strong')).toBeVisible();
  await page.getByText('Ловим сигнал со спутника дома').tap();
  await expect(plot.locator('strong')).toHaveCount(0);
});

test('много репозиториев без ключа: раздел объясняет, почему обновятся не все', async ({ page }) => {
  await withApi(page, { '/releases': { body: [] }, '/commits': { body: [] }, 'api.github.com/repos': githubRepo() });
  await page.goto('/widget/projects-stats');
  await expect(page.getByText('Проектов пока нет')).toBeVisible();
  await seed(page, ['github']);
  const project = (await dump(page)).projects?.[0];
  const sources = Array.from({ length: 21 }, (_, index) => ({ type: 'github', ref: `sputnik-lab/repo-${index}` }));
  await put(page, 'projects', [{ ...project, sources }]);
  await openApp(page, '/projects');
  await expect(page.getByText(/около 20 источников в час, а у тебя их 21/)).toBeVisible();
  await expectNoSideScroll(page);
  await page.screenshot({ path: `${shots}/crowded-${device(page)}.png` });
  await page.getByRole('main').getByRole('button', { name: 'Ввести ключ' }).click();
  await enterKey(page, 'github');
  await expect(page.getByText(/около 20 источников в час/)).toHaveCount(0);
});

test('виджет при 30 проектах с годом истории не ждёт чтения всей истории', async ({ page }) => {
  await withApi(page, { '/releases': { body: [] }, '/commits': { body: [] }, 'api.github.com/repos': githubRepo() });
  await page.goto('/widget/projects-stats');
  await expect(page.getByText('Проектов пока нет')).toBeVisible();
  const projects = Array.from({ length: 30 }, (_, index) => ({
    ...base, id: uuid(index + 1), title: `Проект ${index}`, description: '', status: 'active', color: null, icon: null, links: [],
    sources: [{ type: 'github', ref: repo }], order: index,
  }));
  await put(page, 'projects', projects);
  await put(page, 'metricSnapshots', projects.flatMap(({ id: projectId }, project) =>
    ['stars', 'forks', 'openIssues'].flatMap((name, line) =>
      Array.from({ length: 365 }, (_, day) => ({
        ...base, id: uuid(1_000_000 + project * 10_000 + line * 1000 + day), projectId, source: 'github', ref: repo, metric: name,
        date: addDays(today(), -day), value: 500 - day,
      })),
    ),
  ));
  await page.addInitScript(() => {
    new MutationObserver(() => {
      if (document.querySelector('main li')) document.documentElement.dataset.shown ??= String(performance.now());
    }).observe(document, { childList: true, subtree: true });
  });
  await page.goto('/widget/projects-stats?size=XL');
  await expect(page.locator('main li').first()).toContainText('500');
  const shown = Number(await page.locator('html').getAttribute('data-shown'));
  test.info().annotations.push({ type: 'виджет показан, мс', description: String(Math.round(shown)) });
  // Запас на загруженный компьютер.
  expect(shown).toBeLessThan(1200);
});
