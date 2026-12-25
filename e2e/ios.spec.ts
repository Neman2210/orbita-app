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
  'campusLogin', 'campusGet', 'campusLogout', 'httpRequest', 'httpCancel', 'widgetsPublish',
  'widgetsMarks', 'widgetsInstalled',
];

/** Снимок для виджетов, только нужное тесту. Весь формат: src/features/today/phoneWidgets/snapshot.ts. */
interface Snapshot {
  campus: boolean;
  events: { title: string; kind: string }[];
  notes?: { id: string; title: string; text?: string }[];
  noteCount?: number;
  tasks: { id: string; day: string; title: string; done?: true }[];
}

class FakePhone {
  readonly campus = new FakeCampus();
  readonly keychain = new Map<string, string>();
  readonly opened: string[] = [];
  readonly requests: string[] = [];
  readonly snapshots: Snapshot[] = [];
  hasTelegram = false;
  /** Галочки, нажатые в виджетах и ещё не забранные. */
  readonly marks = new Set<string>();
  /** Какие виджеты стоят на экране «Домой». */
  widgets: string[] = [];

  async call(plugin: string, method: string, { settled = [], ...options }: Record<string, string> & { settled?: string[] } = {}): Promise<unknown> {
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
      case 'widgetsPublish':
        this.snapshots.push(JSON.parse(options.snapshot ?? '') as Snapshot);
        settled.forEach((text) => this.marks.delete(text));
        return { ok: true };
      case 'widgetsMarks':
        return { ok: true, marks: [...this.marks] };
      case 'widgetsInstalled':
        return { ok: true, kinds: this.widgets };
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
    const listeners: ((event: unknown) => void)[] = [];
    Object.assign(window, {
      openWidgetLink: (url: string) => listeners.forEach((listener) => listener({ url })),
      CapacitorCustomPlatform: { name: 'ios' },
      Capacitor: {
        isNativePlatform: () => true,
        PluginHeaders: [
          { name: 'Orbita', methods: promise(names) },
          { name: 'App', methods: [...promise(['getInfo']), { name: 'addListener', rtype: 'callback' }, { name: 'removeListener', rtype: 'callback' }] },
        ],
        nativeCallback: (_plugin: string, _method: string, _options: unknown, listener: (event: unknown) => void) => {
          listeners.push(listener);
          return Promise.resolve(String(listeners.length));
        },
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

test('виджеты: снимок уходит при запуске и после изменений, после выхода из кампуса его данных там нет', async ({ page }) => {
  const phone = await usePhone(page);
  const last = () => phone.snapshots.at(-1);
  await openApp(page);
  await expect.poll(last).toMatchObject({ version: 1, from: '2026-12-23', to: '2026-12-29', campus: false, events: [], tasks: [] });

  await goTo(page, 'Кампус');
  await page.getByRole('button', { name: 'Войти' }).click();
  await expect.poll(() => last()?.events.some(({ title }) => title.startsWith('Введение в телескопы'))).toBe(true);
  await expect.poll(() => last()?.events.some(({ kind }) => kind === 'deadline')).toBe(true);
  expect(last()?.campus).toBe(true);
  expect(Buffer.byteLength(JSON.stringify(last()))).toBeLessThan(32 * 1024);

  await goTo(page, 'Настройки');
  await page.getByRole('button', { name: 'Выйти из кампуса' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Выйти' }).click();
  await expect.poll(last).toMatchObject({ campus: false, events: [] });
});

const openLink = (page: Page, url: string) =>
  page.evaluate((link) => (window as unknown as { openWidgetLink: (url: string) => void }).openWidgetLink(link), url);

test('«Мой день»: «Написать» открывает пустую запись с курсором, нажатие на заметку её саму', async ({ page }, info) => {
  const phone = await usePhone(page);
  phone.widgets = ['app.orbita.plan', 'app.orbita.board'];
  const last = () => phone.snapshots.at(-1);
  await openApp(page);
  await expect.poll(last).toMatchObject({ notes: [], noteCount: 0 });

  const title = page.getByRole('textbox', { name: 'Название записи' });
  await openLink(page, 'orbita://open/notes/new');
  await expect(title).toBeFocused();
  await page.keyboard.type('Купить чай');
  await page.keyboard.press('Enter');
  await page.keyboard.type('И печенье');
  await expect.poll(last).toMatchObject({ notes: [{ title: 'Купить чай', text: 'И печенье' }], noteCount: 1 });
  await page.screenshot({ path: info.outputPath('new-note.png') });

  // Вторая подряд: предыдущая не тронута, новая снова пустая.
  await openLink(page, 'orbita://open/notes/new');
  await expect(title).toHaveValue('');
  await expect(title).toBeFocused();
  await openLink(page, 'orbita://open/today');
  await expect(page).toHaveTitle('Сегодня · Орбита');
  await expect.poll(last).toMatchObject({ noteCount: 1 });

  await openLink(page, `orbita://open/notes/${last()?.notes?.[0]?.id}`);
  await expect(title).toHaveValue('Купить чай');
  await expect(page.getByRole('textbox', { name: 'Текст записи' })).toHaveText('И печенье');

  // Заметки на телефоне уже нет, а виджет её ещё показывает: открывается список, ошибки нет.
  await openLink(page, 'orbita://open/notes/00000000-0000-4000-8000-00000000000a');
  await expect(page).toHaveURL(/\/notes$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Заметки' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Купить чай/ })).toBeVisible();
  await expect(page.getByText('Такой записи нет')).toBeVisible();
  await expectNoSideScroll(page);
  await page.screenshot({ path: info.outputPath('missing-note.png') });

  // Подделки: ни перехода, ни текста, ни удаления.
  const id = last()?.notes?.[0]?.id ?? '';
  for (const url of [`orbita://open/notes/${id}?folder=trash`, `orbita://open/notes/${id}/delete`, 'orbita://open/notes/new?text=Взлом', 'orbita://open/notes/folders']) {
    await openLink(page, url);
  }
  await expect(page).toHaveURL(/\/notes$/);
  expect(last()).toMatchObject({ noteCount: 1 });
});

test('без виджета с заметками их текст из приложения не уходит', async ({ page }) => {
  const phone = await usePhone(page);
  phone.widgets = ['app.orbita.plan'];
  await openApp(page, '/notes/new');
  await expect(page.getByRole('textbox', { name: 'Название записи' })).toBeFocused();
  await page.keyboard.type('Личное');
  await expect(page.getByText(/\d{1,2}:\d{2}/).first()).toBeVisible();
  await expect.poll(() => phone.snapshots.length).toBeGreaterThan(0);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await goTo(page, 'Сегодня');
  expect(JSON.stringify(phone.snapshots)).not.toMatch(/Личное|noteCount/);
});

test('виджеты: нажатие открывает раздел, чужой адрес нет', async ({ page }) => {
  await usePhone(page);
  await openApp(page);
  const open = (url: string) => openLink(page, url);
  await open('orbita://open/settings');
  await open('orbita://open/https://evil.test');
  await expect(page).toHaveURL(/\/today$/);
  await open('orbita://open/campus/assignments');
  await expect(page).toHaveURL(/\/campus\/assignments$/);
  await expect(page).toHaveTitle('Кампус · Орбита');
  await open('orbita://open/today');
  await expect(page).toHaveTitle('Сегодня · Орбита');
});

test('«+» в виджете: окно с курсором, дело без даты встаёт на сегодня и попадает в снимок', async ({ page }, info) => {
  const phone = await usePhone(page);
  const last = () => phone.snapshots.at(-1);
  await openApp(page, '/notes');
  await openLink(page, 'orbita://open/today/new');
  const dialog = page.getByRole('dialog');
  const field = dialog.getByLabel('Что сделать');
  await expect(field).toBeFocused();
  await page.keyboard.type('Купить хлеб');
  await expect(dialog).toContainText('Сегодня');
  // Нажали ещё раз: окно то же, набранное на месте.
  await openLink(page, 'orbita://open/today/new');
  await expect(dialog).toHaveCount(1);
  await expect(field).toHaveValue('Купить хлеб');
  await page.screenshot({ path: info.outputPath('new-task.png') });
  // Подделки ничего не подставляют и не создают.
  for (const url of ['orbita://open/today/new?text=Взлом', 'orbita://open/today/new/', 'orbita://open/today/new#x']) await openLink(page, url);
  await expect(field).toHaveValue('Купить хлеб');
  await page.keyboard.press('Enter');
  await dialog.getByRole('button', { name: 'Готово' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/\/today$/);
  await expect(page.locator('main [data-widget="today-plan"]')).toContainText('Купить хлеб');
  await expect(page.locator('main [data-widget="today-inbox"]')).not.toContainText('Купить хлеб');
  await expect.poll(last).toMatchObject({ tasks: [{ title: 'Купить хлеб', day: '2026-12-23' }] });
  // Закрытое окно не возвращается кнопкой «назад».
  await page.goBack();
  await expect(page).toHaveURL(/\/notes$/);
  await expect(dialog).toHaveCount(0);
});

test('галочка из виджета доходит до приложения при возвращении и переживает перезагрузку', async ({ page }) => {
  const phone = await usePhone(page);
  const last = () => phone.snapshots.at(-1);
  const back = () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await openApp(page, '/today/new');
  await page.getByRole('dialog').getByLabel('Что сделать').fill('Купить хлеб');
  await page.keyboard.press('Enter');
  await page.getByRole('dialog').getByRole('button', { name: 'Готово' }).click();
  await expect.poll(last).toMatchObject({ tasks: [{ title: 'Купить хлеб' }] });
  const { id = '', day = '' } = last()?.tasks[0] ?? {};
  const box = page.locator('main [data-widget="today-plan"]').getByRole('checkbox', { name: 'Сделано: Купить хлеб' });
  await expect(box).not.toBeChecked();

  // Часы страницы стоят: нажатие на минуту позже создания.
  const at = demoNow.getTime() + 60_000;
  await page.clock.setFixedTime(at + 60_000);
  phone.marks.add(`${id}/${day}/1/${at}`).add('мусор');
  await back();
  await expect(box).toBeChecked();
  await expect.poll(() => phone.marks.size).toBe(0);
  expect(last()?.tasks).toMatchObject([{ id, done: true }]);

  phone.marks.add(`${id}/${day}/0/${at + 1_000}`);
  await page.reload();
  await expect.poll(() => phone.marks.size).toBe(0);
  await expect(box).not.toBeChecked();
});
