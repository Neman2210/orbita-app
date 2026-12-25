import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { codeforces, demoSites, type DemoAnswer } from '../src/features/contests/testing/site.ts';
import { campusNow } from '../src/lib/date.ts';
import { expect, expectNoSideScroll, goTo, isPhone, openApp, reloadOffline, test } from './helpers.ts';

const { date: today } = campusNow();
const shots = 'test-results/contests-screen';
const device = (page: Page) => (isPhone(page) ? '390' : '1440');

type Sites = Record<string, DemoAnswer>;
declare global {
  interface Window {
    demo: { sites: Sites; offline: boolean; requests: string[]; opened: string[]; longestBlock: number };
  }
}

/**
 * Веб-версия сама искать не умеет, поэтому тест подставляет мост Electron с выдуманными ответами сайтов.
 * Настоящий мост проверяет e2e/electron/contests.spec.ts.
 */
async function withSites(page: Page, sites: Sites = demoSites(today)): Promise<void> {
  await page.addInitScript((initial) => {
    window.demo = { sites: initial, offline: false, requests: [], opened: [], longestBlock: 0 };
    const ok = () => Promise.resolve();
    const failed = { ok: false, reason: 'unsupported', message: 'В тесте нет.' } as const;
    const cancelled = new Map<string, () => void>();
    window.orbita = {
      launcher: {
        openItem: () => Promise.resolve(failed),
        openUrl: (url) => {
          window.demo.opened.push(url);
          return Promise.resolve({ ok: true });
        },
      },
      secrets: { isPersistent: () => Promise.resolve(false), get: () => Promise.resolve(null), set: ok, delete: ok },
      campus: { openLogin: () => Promise.resolve(failed), get: () => Promise.resolve(failed), logout: () => Promise.resolve(failed) },
      speech: { openTyping: () => Promise.reject(new Error('В тесте нет')) },
      http: {
        request: async (id, { url }) => {
          window.demo.requests.push(url);
          if (window.demo.offline) return { ok: false, reason: 'offline', message: 'Нет сети.' };
          const { sites: known } = window.demo;
          const answer = Object.entries(known).find(([part]) => url.includes(part))?.[1] ?? known['*'];
          if (!answer) return { ok: false, reason: 'failed', message: 'Сайт не ответил.' };
          const stopped = new Promise<true>((resolve) => cancelled.set(id, () => resolve(true)));
          const waited = new Promise<false>((resolve) => setTimeout(() => resolve(false), answer.delay ?? 5));
          if (await Promise.race([stopped, waited])) return { ok: false, reason: 'cancelled', message: 'Запрос отменён.' };
          return { ok: true, status: answer.status, finalUrl: url, contentType: 'text/html', body: answer.body };
        },
        cancel: (id) => Promise.resolve(cancelled.get(id)?.()),
      },
      desktop: {
        widgets: {
          get: () =>
            Promise.resolve({ widgets: [], look: { background: 'app', opacity: 82, clear: null }, wallpaper: 'still', canRestore: false, screens: [], editing: false, blocked: false, hidden: false, shortcut: { keys: '', works: true } }),
          add: () => Promise.resolve({ ok: true }),
          update: () => Promise.resolve({ ok: true }),
          setLook: ok,
          arrange: () => Promise.resolve({ ok: true }),
          restore: ok,
          shift: ok,
          remove: ok,
          setEditing: ok,
          setHidden: ok,
          onChange: () => () => undefined,
        },
        widgetWindow: {
          get: () => Promise.reject(new Error('В тесте нет')),
          drag: ok,
          resize: () => Promise.resolve({ ok: true }),
          remove: ok,
          finishEditing: ok,
          arrange: () => Promise.resolve({ ok: true }),
          restore: ok,
          focus: ok,
          type: ok,
          setHidden: ok,
          onState: () => () => undefined,
        },
        pickProgram: () => Promise.resolve(null),
        listInstalled: () => Promise.resolve([]),
        bindInstalled: () => Promise.reject(new Error('В тесте нет')),
        listPrograms: () => Promise.resolve([]),
        forgetProgram: ok,
        getBackground: () => Promise.reject(new Error('В тесте нет')),
        releaseBackground: ok,
        onBackground: () => () => undefined,
        getAutostart: () => Promise.resolve(false),
        setAutostart: ok,
        getCloseToTray: () => Promise.resolve(null),
        setCloseToTray: ok,
      },
      getAppVersion: () => Promise.resolve('0.0.0'),
      openSection: ok,
      onOpenSection: () => () => undefined,
    };
  }, sites);
}

const refresh = (page: Page) => page.getByRole('button', { name: 'Обновить', exact: true });
const row = (page: Page, title: string) => page.locator('main li').filter({ has: page.getByRole('link', { name: title }) });
const source = (page: Page, name: string) => page.locator(`[data-source="${name}"]`);
const show = (page: Page, name: RegExp) => page.getByRole('radiogroup', { name: 'Показать' }).getByText(name).click();
/** Кеш и отметки пишутся в базу после показа: ждём, пока поиск закончится. */
const finished = async (page: Page) => {
  await expect(refresh(page)).toBeVisible();
  await expect(page.getByText(/^Обновлено /)).toBeVisible();
};
const openSources = async (page: Page) => {
  if (isPhone(page)) await page.getByRole('button', { name: /^Ответили/ }).click();
};
const dates = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<{ title: string; kind: string; status: string }[]>((resolve) => {
        const open = indexedDB.open('orbita');
        open.onsuccess = () => {
          const all = open.result.transaction('externalEvents').objectStore('externalEvents').getAll();
          all.onsuccess = () => {
            open.result.close();
            resolve(all.result as { title: string; kind: string; status: string }[]);
          };
        };
      }),
  );

test('сам ищет при первом открытии, показывает список и состояние источников', async ({ page }) => {
  await withSites(page);
  await openApp(page, '/contests');
  await finished(page);
  await expect(page.getByRole('link', { name: 'Орбитальный хакатон' })).toBeVisible();
  await expect(page.getByText('Часть источников не ответила')).toBeVisible();
  await openSources(page);
  await expect(source(page, 'devpost')).toContainText('40 событий');
  await expect(source(page, 'mlh')).toHaveAttribute('data-state', 'done');
  await expect(source(page, 'olymphack')).toHaveAttribute('data-state', 'failed');
  await expect(source(page, 'olymphack')).toContainText('не пускает автоматические запросы, код 403');
  await expectNoSideScroll(page);

  // Данные свежие: второе открытие в сеть не идёт.
  await page.reload();
  await finished(page);
  await expect(page.getByRole('link', { name: 'Орбитальный хакатон' })).toBeVisible();
  expect(await page.evaluate(() => window.demo.requests)).toEqual([]);
});

test('чужой текст не становится разметкой, ссылки открывает платформа', async ({ page }) => {
  await withSites(page);
  await openApp(page, '/contests');
  await finished(page);
  await page.getByRole('searchbox').fill('опасное');
  await expect(page.getByRole('link', { name: 'Опасное название жирным' })).toBeVisible();
  await expect(page.locator('main img, main h3 b')).toHaveCount(0);
  await page.getByRole('link', { name: 'Опасное название жирным' }).click();
  expect(await page.evaluate(() => window.demo.opened)).toEqual(['https://demo.example/danger']);
  const schemes = await page.locator('main a[target]').evaluateAll((links) => links.map((link) => new URL((link as HTMLAnchorElement).href).protocol));
  expect(new Set(schemes)).toEqual(new Set(['https:']));
});

test('фильтры, поиск по словам и сброс', async ({ page }) => {
  await withSites(page);
  await openApp(page, '/contests');
  await finished(page);
  await page.getByRole('button', { name: /^Где:/ }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Только Казахстан' }).click();
  await expect(page.getByRole('link', { name: 'Qazaq Space Challenge' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Орбитальный хакатон' })).toHaveCount(0);

  // Выбор помнит устройство.
  await page.reload();
  await expect(page.getByRole('button', { name: 'Где: Только Казахстан' })).toBeVisible();
  await page.getByRole('searchbox').fill('такого точно нет');
  await expect(page.getByText('Ничего не подошло')).toBeVisible();
  await page.getByRole('button', { name: 'Сбросить фильтры' }).click();
  await expect(page.getByRole('link', { name: 'Орбитальный хакатон' })).toBeVisible();

  // «робот» находит и английские темы, порядок по сроку меняет группы.
  await page.getByRole('searchbox').fill('робот');
  await expect(page.getByRole('link', { name: /^ИИ и роботы/ }).first()).toBeVisible();
  await page.getByRole('searchbox').fill('');
  await page.getByRole('button', { name: /^Порядок:/ }).click();
  await page.getByRole('menuitemcheckbox', { name: 'По сроку' }).click();
  await expect(page.getByRole('heading', { name: 'Ближайшие 7 дней' })).toBeVisible();
});

test('отметки переживают новый поиск и исчезновение события, сроки попадают в план', async ({ page }) => {
  await withSites(page);
  await openApp(page, '/contests');
  await finished(page);
  await row(page, 'Орбитальный хакатон').getByRole('button', { name: 'Сохранить' }).click();
  await expect(row(page, 'Орбитальный хакатон').getByRole('button', { name: 'Сохранено' })).toHaveAttribute('aria-pressed', 'true');
  await row(page, 'Орбитальный хакатон').getByRole('button', { name: 'Заметка' }).click();
  await page.getByRole('dialog').getByRole('textbox').fill('Собрать команду');
  await page.keyboard.press('Escape');
  await expect(row(page, 'Орбитальный хакатон')).toContainText('Собрать команду');
  await row(page, 'Qazaq Space Challenge').getByRole('button', { name: 'Подал заявку' }).click();
  await row(page, 'Лунный джем для школьников').getByRole('button', { name: 'Скрыть' }).click();
  await expect(page.getByRole('link', { name: 'Лунный джем для школьников' })).toHaveCount(0);

  await expect
    .poll(async () => (await dates(page)).map(({ title, kind, status }) => `${title}, ${kind}, ${status}`).sort())
    .toEqual(['Qazaq Space Challenge, deadline, applied', 'Орбитальный хакатон, deadline, saved']);

  // Devpost больше не показывает ничего из прежнего, остальные работают.
  await page.evaluate((round) => {
    window.demo.sites['devpost.com'] = { status: 200, body: '{"hackathons":[],"meta":{}}' };
    window.demo.sites['codeforces.com'] = round;
  }, codeforces('Demo Round 2'));
  await refresh(page).click();
  await expect(page.getByRole('link', { name: 'Demo Round 2' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Орбитальный хакатон' })).toHaveCount(0);

  await show(page, /^Сохранённые 1$/);
  await expect(row(page, 'Орбитальный хакатон')).toContainText('Собрать команду');
  await expect(row(page, 'Орбитальный хакатон')).toContainText('Источник больше не показывает это событие');
  await show(page, /^Поданные 1$/);
  await expect(page.getByRole('link', { name: 'Qazaq Space Challenge' })).toBeVisible();
  await show(page, /^Скрытые$/);
  await row(page, 'Лунный джем для школьников').getByRole('button', { name: 'Вернуть' }).click();
  await expect(page.getByText('Скрытых нет')).toBeVisible();
  expect(await dates(page)).toHaveLength(2);
});

test('упавший источник хранит прежние находки, повтор спрашивает только его', async ({ page }) => {
  await withSites(page);
  await openApp(page, '/contests');
  await finished(page);
  await page.evaluate((round) => {
    window.demo.sites['devpost.com'] = { status: 404, body: '' };
    window.demo.sites['codeforces.com'] = round;
  }, codeforces('Demo Round 2'));
  await refresh(page).click();
  await expect(page.getByRole('link', { name: 'Demo Round 2' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Demo Round 1' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Орбитальный хакатон' })).toBeVisible();
  await openSources(page);
  await expect(source(page, 'devpost')).toContainText('показываем находки от');

  await page.evaluate(() => (window.demo.requests = []));
  await page.getByRole('button', { name: 'Повторить', exact: true }).click();
  await finished(page);
  const asked = await page.evaluate(() => window.demo.requests);
  expect(asked.length).toBeGreaterThan(0);
  expect(asked.filter((url) => /codeforces|hackclub|mlh|ctftime/.test(url))).toEqual([]);
});

test('отмена останавливает поиск, успевшее остаётся', async ({ page }) => {
  const sites = demoSites(today);
  await withSites(page, { ...sites, '*': { status: 200, body: '', delay: 60_000 } });
  await openApp(page, '/contests');
  await expect(page.getByText(/^Ищем: ответили [5-9] из 14/)).toBeVisible();
  await page.getByRole('button', { name: 'Отменить' }).click();
  await expect(page.getByText('Поиск отменён')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Орбитальный хакатон' })).toBeVisible();
});

test('без сети виден кеш, а без кеша понятное объяснение', async ({ page }) => {
  await withSites(page);
  await openApp(page, '/today');
  // С мостом Electron приложение не включает service worker, файлы у него и так на диске. Здесь он нужен для перезагрузки.
  await page.evaluate(async () => {
    await navigator.serviceWorker.register('/sw.js');
    await navigator.serviceWorker.ready;
  });
  await page.context().setOffline(true);
  await goTo(page, 'Конкурсы');
  await expect(page.getByText('Нет сети')).toBeVisible();
  await page.screenshot({ path: `${shots}/offline-empty-${device(page)}.png` });

  await page.context().setOffline(false);
  await page.reload();
  await finished(page);
  await row(page, 'Орбитальный хакатон').getByRole('button', { name: 'Сохранить' }).click();
  await reloadOffline(page);
  await expect(page.getByText('Нет сети')).toBeVisible();
  await expect(row(page, 'Орбитальный хакатон').getByRole('button', { name: 'Сохранено' })).toBeVisible();
  expect(await page.evaluate(() => window.demo.requests)).toEqual([]);
  await refresh(page).click();
  await expect(page.getByText('Нет сети')).toBeVisible();
});

test('ни один источник не ответил', async ({ page }) => {
  await withSites(page, { '*': { status: 403, body: 'Подтвердите, что вы не робот' } });
  await openApp(page, '/contests');
  await expect(page.getByText('Источники не ответили')).toBeVisible();
  await page.screenshot({ path: `${shots}/all-failed-${device(page)}.png`, fullPage: true });
});

test('в вебе без моста раздел объясняет, где работает поиск', async ({ page }) => {
  await openApp(page, '/contests');
  await expect(page.getByText('Поиск работает в приложении для ПК')).toBeVisible();
  await expect(refresh(page)).toHaveCount(0);
});

test('600 событий: разбор в Worker, интерфейс не замирает, фильтр быстрый', async ({ page }) => {
  await withSites(page, demoSites(today, 600));
  // Пульс раз в 8 мс: самая длинная пауза между ударами это время, когда страница не отвечала.
  await page.addInitScript(() => {
    let last = performance.now();
    setInterval(() => {
      const now = performance.now();
      window.demo.longestBlock = Math.max(window.demo.longestBlock, now - last);
      last = now;
    }, 8);
  });
  const workers: string[] = [];
  page.on('worker', (worker) => workers.push(worker.url()));
  await openApp(page, '/contests');
  // Загрузка самой страницы сюда не входит: меряем поиск, разбор и показ списка.
  await page.evaluate(() => (window.demo.longestBlock = 0));
  await finished(page);
  await expect(page.getByText(/Открыто 60\d/)).toBeVisible();
  expect(workers.some((url) => /\/assets\/worker-/.test(url))).toBe(true);
  // Строки появляются частями.
  expect(await page.locator('main li h3').count()).toBeLessThanOrEqual(100);
  const searching = await page.evaluate(() => window.demo.longestBlock);
  // Сам измеритель работает: нарочно занятый поток он видит.
  await page.evaluate(() => {
    const until = performance.now() + 700;
    while (performance.now() < until);
  });
  await expect.poll(() => page.evaluate(() => window.demo.longestBlock)).toBeGreaterThanOrEqual(690);

  await page.evaluate(() => (window.demo.longestBlock = 0));
  await page.getByRole('searchbox').pressSequentially('космос', { delay: 40 });
  await expect(page.getByText(/^Подходит/)).toBeVisible();
  await page.getByRole('searchbox').fill('');
  await expect(page.getByText(/Открыто 60\d/)).toBeVisible();
  await page.getByRole('button', { name: /^Показать ещё/ }).first().click();
  const filtering = await page.evaluate(() => window.demo.longestBlock);
  // Запас на загруженный компьютер: рядом идут другие проверки.
  test.info().annotations.push({ type: 'самый длинный блок, мс', description: `поиск ${searching}, фильтр ${filtering}` });
  expect(searching).toBeLessThan(400);
  expect(filtering).toBeLessThan(400);
});

test('доступность и зоны касания', async ({ page }) => {
  test.slow();
  await withSites(page);
  await openApp(page, '/contests');
  await finished(page);
  await row(page, 'Орбитальный хакатон').getByRole('button', { name: 'Сохранить' }).click();
  await openSources(page);
  const check = async (name: string) => {
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect({ name, violations: violations.map(({ id, nodes }) => [id, nodes[0]?.html]) }).toEqual({ name, violations: [] });
  };
  await check('список');
  if (isPhone(page)) {
    // Самый узкий телефон: все кнопки строки на месте, значки не сжаты.
    await page.setViewportSize({ width: 360, height: 780 });
    await expectNoSideScroll(page);
    const icons = await page.locator('main li button svg').evaluateAll((all) => all.map((svg) => svg.getBoundingClientRect().width));
    expect(Math.min(...icons)).toBeGreaterThanOrEqual(13);
    await page.setViewportSize({ width: 390, height: 844 });
    // Маленькая на вид кнопка расширяет зону касания через ::after, поэтому спрашиваем браузер, кто под пальцем.
    const small = await page.locator('main :is(a, button)').evaluateAll((targets) =>
      targets.flatMap((target) => {
        target.scrollIntoView({ block: 'center' });
        const box = target.getBoundingClientRect();
        const after = getComputedStyle(target, '::after');
        const height = Math.max(box.height, after.position === 'absolute' ? parseFloat(after.height) : 0);
        const width = Math.max(box.width, after.position === 'absolute' ? parseFloat(after.width) : 0);
        return box.width > 0 && (height < 43.5 || width < 43.5) ? [`${target.textContent || target.getAttribute('aria-label')}: ${width}x${height}`] : [];
      }),
    );
    expect(small).toEqual([]);
  }

  await row(page, 'Орбитальный хакатон').getByRole('button', { name: 'Заметка' }).click();
  await check('заметка');
  await page.keyboard.press('Escape');
  await openApp(page, '/settings');
  for (const part of await page.locator('main details').all()) await part.locator('summary').click();
  await check('настройки');
  await expectNoSideScroll(page);
  await page.locator('section').filter({ has: page.locator('details') }).screenshot({ path: `${shots}/settings-${device(page)}.png` });
});

test('с клавиатуры: скрытие переводит фокус на соседа и отменяется', async ({ page }) => {
  await withSites(page);
  await openApp(page, '/contests');
  await finished(page);
  const hide = row(page, 'Орбитальный хакатон').getByRole('button', { name: 'Скрыть' });
  await hide.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('link', { name: 'Орбитальный хакатон' })).toHaveCount(0);
  expect(await page.evaluate(() => document.activeElement?.closest('main li h3') !== null)).toBe(true);
  await page.getByRole('status').getByRole('button', { name: 'Отменить' }).click();
  await expect(page.getByRole('link', { name: 'Орбитальный хакатон' })).toBeVisible();
});

test('фокус не теряется, когда исчезает последняя строка', async ({ page }) => {
  await withSites(page);
  await openApp(page, '/contests');
  await finished(page);
  await row(page, 'Орбитальный хакатон').getByRole('button', { name: 'Сохранить' }).click();
  await show(page, /^Сохранённые 1$/);
  const saved = row(page, 'Орбитальный хакатон').getByRole('button', { name: 'Сохранено' });
  await expect(page.locator('main li h3')).toHaveCount(1);
  await saved.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByText('Сохранённых пока нет')).toBeVisible();
  await expect(page.getByRole('radio', { name: 'Сохранённые' })).toBeFocused();
});

test('включённый впервые источник предлагают спросить', async ({ page }) => {
  await withSites(page);
  await openApp(page, '/settings');
  await page.getByText('Источники', { exact: true }).click();
  const toggle = page.getByRole('switch', { name: 'Codeforces' });
  await expect(toggle).toBeVisible();
  for (const name of (await page.locator('main details label:has([role="switch"])').allTextContents()).filter((title) => title !== 'Hack Club')) {
    await page.locator('main details').getByText(name, { exact: true }).click();
    await expect(page.getByRole('switch', { name })).not.toBeChecked();
  }
  await goTo(page, 'Конкурсы');
  await finished(page);
  await goTo(page, 'Настройки');
  await page.getByText('Источники', { exact: true }).click();
  await page.getByText('Codeforces', { exact: true }).click();
  await expect(toggle).toBeChecked();
  await goTo(page, 'Конкурсы');
  await expect(page.getByText('Есть источники, которых ещё не спрашивали')).toBeVisible();
  await page.getByRole('button', { name: 'Спросить' }).click();
  await expect(page.getByRole('link', { name: 'Demo Round 1' })).toBeVisible();
  await expect(page.getByText('Есть источники, которых ещё не спрашивали')).toHaveCount(0);
});

test('настройки меняют список без сети и следующий поиск', async ({ page }) => {
  await withSites(page);
  await openApp(page, '/contests');
  await finished(page);
  await page.evaluate(() => (window.demo.requests = []));
  await goTo(page, 'Настройки');
  await page.getByText('Источники', { exact: true }).click();
  await page.getByText('Devpost', { exact: true }).click();
  await expect(page.getByRole('switch', { name: 'Devpost' })).not.toBeChecked();
  await page.getByText('Каналы Telegram').click();
  await page.getByLabel('Новый канал').fill('нет');
  await page.getByLabel('Новый канал').press('Enter');
  await expect(page.getByText(/Имя канала: латинские/)).toBeVisible();
  await page.getByLabel('Новый канал').fill('https://t.me/demo_channel');
  await page.getByLabel('Новый канал').press('Enter');
  await expect(page.getByText('@demo_channel')).toBeVisible();

  await goTo(page, 'Конкурсы');
  await expect(page.getByRole('link', { name: 'Demo Round 1' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Орбитальный хакатон' })).toHaveCount(0);
  expect(await page.evaluate(() => window.demo.requests)).toEqual([]);
  await refresh(page).click();
  await finished(page);
  const asked = await page.evaluate(() => window.demo.requests);
  expect(asked.some((url) => url.includes('t.me/s/demo_channel'))).toBe(true);
  expect(asked.some((url) => url.includes('devpost.com'))).toBe(false);
});

test('виджет: ближайший срок и новые находки, в сетке и в отдельном окне', async ({ page }) => {
  const workers: string[] = [];
  page.on('worker', (worker) => workers.push(worker.url()));
  await withSites(page);
  await openApp(page, '/contests');
  await finished(page);
  for (const title of ['Орбитальный хакатон', 'Qazaq Space Challenge']) {
    await row(page, title).getByRole('button', { name: 'Сохранить' }).click();
    await expect(row(page, title).getByRole('button', { name: 'Сохранено' })).toBeVisible();
  }
  await goTo(page, 'Сегодня');
  await expect(page.locator('[data-widget="contests-next"]')).toContainText('Орбитальный хакатон');

  const start = page.viewportSize() ?? { width: 1440, height: 900 };
  for (const [size, width, height] of [
    ['S', 220, 180],
    ['M', 360, 280],
    ['L', 460, 460],
    ['XL', 760, 420],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto(`/widget/contests-next?size=${size}`);
    const card = page.locator('main > section');
    await expect(card).toContainText('Орбитальный хакатон');
    expect(await card.boundingBox(), size).toEqual({ x: 0, y: 0, width, height });
    expect(await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight])).toEqual([width, height]);
    if (start.width > 768) await page.screenshot({ path: `${shots}/widget-${size}.png` });
  }
  // CSP окна виджета тоже пускает Worker.
  const answer = await page.evaluate(
    (url) =>
      new Promise<string>((resolve) => {
        const worker = new Worker(url, { type: 'module' });
        worker.onmessage = ({ data }: MessageEvent<{ type: string }>) => resolve(data.type);
        worker.onerror = () => resolve('ошибка');
      }),
    workers.find((url) => url.includes('/assets/worker-')) ?? '',
  );
  expect(answer).toBe('ready');
});

test('скриншоты в трёх палитрах', async ({ page }) => {
  test.slow();
  await withSites(page, demoSites(today, 120));
  await openApp(page, '/contests');
  await finished(page);
  await row(page, 'Орбитальный хакатон').getByRole('button', { name: 'Сохранить' }).click();
  await row(page, 'Qazaq Space Challenge').getByRole('button', { name: 'Подал заявку' }).click();
  await expect(page.getByRole('radio', { name: 'Поданные 1' })).toBeAttached();
  for (const [name, title] of Object.entries({ green: 'Зелёная', red: 'Красная', cyan: 'Сине-голубая' })) {
    await openApp(page, '/settings');
    await page.getByText(title, { exact: true }).click();
    await expect(page.getByRole('radio', { name: title })).toBeChecked();
    await openApp(page, '/contests');
    await expect(page.getByRole('link', { name: 'Орбитальный хакатон' })).toBeVisible();
    await page.screenshot({ path: `${shots}/list-${device(page)}-${name}.png` });
    if (name === 'green') await page.screenshot({ path: `${shots}/list-full-${device(page)}.png`, fullPage: true });
    if (name === 'red') await show(page, /^Скрытые$/);
    if (name === 'red') await page.screenshot({ path: `${shots}/hidden-empty-${device(page)}-${name}.png` });
    if (name === 'red') await show(page, /^Все$/);
    await expect(page.getByRole('radio', { name: 'Все', exact: true })).toBeChecked();
  }
});
