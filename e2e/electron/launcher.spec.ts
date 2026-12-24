import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ElectronApplication, Page } from '@playwright/test';
import { expect, launch, test as base } from './helpers.ts';

const electronPath = createRequire(import.meta.url)('electron') as unknown as string;
const csc = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';

/** Программа без окна: дописывает рядом с собой, с чем её запустили, и сразу выходит. */
const source = `
using System; using System.IO; using System.Reflection;
static class Probe { static void Main(string[] args) {
  string self = Assembly.GetExecutingAssembly().Location;
  File.AppendAllText(self + ".log", Environment.CurrentDirectory + "|" + string.Join("|", args) + "\\n");
} }`;

const test = base.extend<object, { probe: string }>({
  probe: [
    // eslint-disable-next-line no-empty-pattern -- Playwright требует деструктуризацию
    async ({}, use) => {
      const folder = mkdtempSync(join(tmpdir(), 'orbita-probe-'));
      writeFileSync(join(folder, 'probe.cs'), source);
      execFileSync(csc, ['/nologo', '/target:winexe', `/out:${join(folder, 'probe.exe')}`, join(folder, 'probe.cs')], {
        windowsHide: true,
      });
      await use(join(folder, 'probe.exe'));
      rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    },
    { scope: 'worker' },
  ],
});

// Невидимое окно рисует около кадра в секунду, поэтому каждое нажатие занимает до двух секунд.
test.describe.configure({ timeout: 240_000 });

// Приложение выходит за десятки миллисекунд, но процесс ещё ждёт, пока отключится отладчик Playwright:
// на занятом компьютере бывало больше 12 секунд.
const exitTimeout = 60_000;

const runs = (program: string) =>
  existsSync(`${program}.log`) ? readFileSync(`${program}.log`, 'utf8').trim().split('\n') : [];

async function open(userData: string, env: Record<string, string> = {}) {
  const app = await launch(userData, [], env);
  const view = await app.firstWindow();
  await expect(view.locator('main h1')).toBeVisible();
  return { app, view };
}

/** Системное окно выбора файла не показывается: сразу отвечает этим путём. */
const answerDialog = (app: ElectronApplication, path: string | null) =>
  app.evaluate(({ dialog }, chosen) => {
    dialog.showOpenDialog = () => Promise.resolve({ canceled: chosen === null, filePaths: chosen === null ? [] : [chosen] });
  }, path);

const openLauncher = async (view: Page) => {
  await view.getByRole('link', { name: 'Запуск', exact: true }).click();
  await expect(view.getByRole('heading', { name: 'Запуск', level: 1 })).toBeVisible();
};

test('готовые ярлыки: поиск в меню «Пуск», запуск, ненайденное видно', async ({ userData, probe }) => {
  const list = join(userData, 'start-apps.json');
  writeFileSync(list, JSON.stringify([
    { Name: 'Claude', AppID: 'Test_1!Claude', Package: 'Test_1' },
    { Name: 'Telegram', AppID: 'Test.Telegram', Target: 'C:\\t\\Telegram.exe' },
    { Name: 'Удалить Telegram', AppID: 'C:\\t\\unins000.exe' },
  ]));
  const { app, view } = await open(userData, { ORBITA_START_APPS: list, ORBITA_APP_OPENER: probe });
  await openLauncher(view);
  await expect(view.getByRole('button', { name: 'ChatGPT Не найдено' })).toBeVisible();
  await expect(view.getByRole('button', { name: 'Chrome Не найдено' })).toBeVisible();
  await view.getByRole('button', { name: 'Claude', exact: true }).click();
  await expect.poll(() => runs(probe).at(-1)).toMatch(/\|shell:AppsFolder\\Test_1!Claude$/);
  const seen = await view.evaluate(() => window.orbita?.desktop.listPrograms());
  expect(seen?.map(({ name }) => name).sort()).toEqual(['Claude', 'Telegram']);
  expect(JSON.stringify(seen)).not.toContain('Test');
  await view.screenshot({ path: 'test-results/electron-launcher.png' });

  // Ненайденная программа ведёт сразу к выбору.
  await view.getByRole('button', { name: 'ChatGPT Не найдено' }).click();
  await expect(view.getByRole('dialog').getByRole('button', { name: 'Из меню «Пуск»' })).toBeVisible();
  await app.close();
});

test('IPC: неизвестный id, опасные файлы и ссылки отклоняются', async ({ app, view, userData, probe }) => {
  const script = join(userData, 'script.bat');
  writeFileSync(script, '@echo off');
  const id = crypto.randomUUID();
  const call = (action: 'open' | 'pick' | 'list') =>
    view.evaluate(
      async ([name, item]) => {
        const bridge = window.orbita;
        if (!bridge) throw new Error('Нет моста');
        const run = { open: () => bridge.launcher.openItem(item), pick: () => bridge.desktop.pickProgram(item), list: () => bridge.desktop.listPrograms() };
        return run[name]().catch(() => 'отклонено');
      },
      [action, id] as const,
    );
  const before = runs(probe).length;
  expect(await call('open')).toMatchObject({ ok: false, reason: 'not-found' });
  await answerDialog(app, script);
  expect(await call('pick')).toBe('отклонено');
  expect(await call('open')).toMatchObject({ ok: false, reason: 'not-found' });
  await answerDialog(app, null);
  expect(await call('pick')).toBeNull();

  // Путь с пробелом и кириллицей, рабочая папка программы своя.
  const folder = join(userData, 'Моя папка');
  mkdirSync(folder);
  const program = join(folder, 'проба.exe');
  copyFileSync(probe, program);
  await answerDialog(app, program);
  expect(await call('pick')).toEqual({ itemId: id, name: 'проба.exe' });
  expect(await call('open')).toEqual({ ok: true });
  await expect.poll(() => runs(program)).toEqual([`${folder}|`]);
  expect(runs(probe)).toHaveLength(before);
  expect(JSON.stringify(await call('list'))).not.toContain('Моя папка');

  await expect(() => rmSync(program)).toPass();
  expect(await call('open')).toMatchObject({ ok: false, reason: 'not-configured' });

  await app.evaluate(({ shell }) => {
    const opened: string[] = [];
    Object.assign(globalThis, { opened });
    shell.openExternal = (url) => Promise.resolve(void opened.push(url));
  });
  const links = await view.evaluate(async () => {
    const seen: string[] = [];
    for (const url of ['https://site.test/a?b=1&c=2', 'https://google.com@evil.test/', 'ms-settings:', 'file://server/a.exe', 'tg://x']) {
      seen.push(await (window.orbita?.launcher.openUrl(url) ?? Promise.reject(new Error())).then(() => 'открыто', () => 'отклонено'));
    }
    return seen;
  });
  expect(links).toEqual(['открыто', ...Array<string>(4).fill('отклонено')]);
  expect(await app.evaluate(() => (globalThis as unknown as { opened: string[] }).opened)).toEqual(['https://site.test/a?b=1&c=2']);
});

test('свой ярлык и набор с частичным отказом, всё переживает перезапуск и битый файл', async ({ userData, probe }) => {
  const program = join(userData, 'проба.exe');
  copyFileSync(probe, program);
  const first = await open(userData);
  await openLauncher(first.view);
  await answerDialog(first.app, program);
  await first.view.getByRole('button', { name: 'Добавить ярлык' }).click();
  await first.view.getByText('Программа', { exact: true }).first().click();
  await first.view.getByRole('button', { name: 'Выбрать файл' }).click();
  await expect(first.view.getByLabel('Название')).toHaveValue('проба');
  await first.view.getByRole('button', { name: 'Добавить', exact: true }).click();
  await expect(first.view.getByRole('dialog')).toHaveCount(0);

  await first.view.getByRole('button', { name: 'Создать набор' }).click();
  await first.view.getByLabel('Название').fill('Учёба');
  await first.view.getByRole('dialog').getByText('Claude', { exact: true }).click();
  await first.view.getByRole('dialog').getByText('проба', { exact: true }).click();
  await first.view.getByRole('button', { name: 'Создать', exact: true }).click();
  await first.view.getByRole('button', { name: 'Открыть набор «Учёба»' }).click();
  await expect(first.view.getByText('Открыто: 1 из 2. Не открылось: Claude.')).toBeVisible();
  await expect.poll(() => runs(program)).toHaveLength(1);
  await first.app.close();

  writeFileSync(join(userData, 'launcher.json'), '{"programs":{"');
  const second = await open(userData);
  await openLauncher(second.view);
  await second.view.getByRole('button', { name: 'проба', exact: true }).click();
  await expect.poll(() => runs(program)).toHaveLength(2);

  // Тот же ярлык в отдельном окне виджета.
  await second.view.goto('app://orbita/widget/launcher-quick?size=M');
  await second.view.getByRole('button', { name: 'проба' }).click();
  await expect.poll(() => runs(program)).toHaveLength(3);
  await second.app.close();
});

test('программа из меню «Пуск»: поиск, запуск, наружу только имя, чужой id отклоняется', async ({ userData, probe }) => {
  const list = join(userData, 'start-apps.json');
  const discord = { Name: 'Discord', AppID: 'com.squirrel.Discord.Discord', Target: 'C:\\u\\Update.exe', Arguments: '--processStart Discord.exe' };
  const store = { Name: 'Калькулятор', AppID: 'Test.Calc_1!App', Package: 'Test.Calc_1' };
  writeFileSync(list, JSON.stringify([
    store,
    discord,
    { Name: 'Сценарий', AppID: 'Test.Script', Target: 'C:\\u\\run.bat' },
    { Name: 'Консоль с командой', AppID: 'Test.Cmd', Target: 'C:\\Windows\\System32\\cmd.exe', Arguments: '/c del x' },
    { Name: 'Сайт', AppID: 'https://evil.test/' },
  ]));
  const { app, view } = await open(userData, { ORBITA_START_APPS: list, ORBITA_APP_OPENER: probe });
  await openLauncher(view);
  for (const [query, name] of [['disc', 'Discord'], ['кальк', 'Калькулятор']] as const) {
    await view.getByRole('button', { name: 'Добавить ярлык' }).click();
    await view.getByText('Программа', { exact: true }).first().click();
    await view.getByRole('button', { name: 'Из меню «Пуск»' }).click();
    const picker = view.getByRole('dialog', { name: 'Программы на этом ПК' });
    await expect(picker.getByRole('listitem')).toHaveText(['Калькулятор', 'Discord']);
    // Фокус сразу в поиске: на «Закрыть» пробел закрыл бы окно.
    await expect(picker.getByRole('searchbox')).toBeFocused();
    await view.keyboard.press('Space');
    await expect(picker).toBeVisible();
    if (query === 'disc') await view.screenshot({ path: 'test-results/electron-picker.png' });
    await picker.getByRole('searchbox').fill(query);
    await expect(picker.getByRole('listitem')).toHaveCount(1);
    await picker.getByRole('button', { name }).click();
    await expect(view.getByRole('textbox', { name: 'Название' })).toHaveValue(name);
    await view.getByRole('button', { name: 'Добавить', exact: true }).click();
    await expect(view.getByRole('dialog')).toHaveCount(0);
  }
  await view.getByRole('button', { name: 'Discord', exact: true }).click();
  await expect.poll(() => runs(probe).at(-1)).toMatch(/\|shell:AppsFolder\\com\.squirrel\.Discord\.Discord$/);
  await view.getByRole('button', { name: 'Калькулятор', exact: true }).click();
  await expect.poll(() => runs(probe).at(-1)).toMatch(/\|shell:AppsFolder\\Test\.Calc_1!App$/);

  const answers = await view.evaluate(async () => {
    const desktop = window.orbita?.desktop;
    if (!desktop) throw new Error('Нет моста');
    const item = crypto.randomUUID();
    const attempt = (id: string) => desktop.bindInstalled(item, id).then(() => 'принято', () => 'отклонено');
    const old = await desktop.listInstalled();
    const next = await desktop.listInstalled();
    return {
      keys: [...new Set(next.flatMap(Object.keys))].sort(),
      text: JSON.stringify(next),
      tries: [
        await attempt(crypto.randomUUID()),
        await attempt('com.squirrel.Discord.Discord'),
        await attempt(old[0]?.id ?? ''),
        await attempt(next[0]?.id ?? ''),
      ],
    };
  });
  expect(answers.keys).toEqual(['id', 'name']);
  expect(answers.text).not.toMatch(/squirrel|Test\.Calc|Update/);
  expect(answers.tries).toEqual(['отклонено', 'отклонено', 'отклонено', 'принято']);

  // Программу удалили, пока приложение было закрыто: Проводник не вызывается, предлагаем выбрать заново.
  await app.close();
  writeFileSync(list, JSON.stringify([store]));
  const count = runs(probe).length;
  const again = await open(userData, { ORBITA_START_APPS: list, ORBITA_APP_OPENER: probe });
  await openLauncher(again.view);
  await again.view.getByRole('button', { name: 'Discord', exact: true }).click();
  await expect(again.view.getByText('Discord больше нет в меню «Пуск»')).toBeVisible();
  expect(runs(probe)).toHaveLength(count);
  await again.app.close();
});

test('«Отмена» и «Сайт» не меняют программу ярлыка', async ({ userData, probe }) => {
  const list = join(userData, 'start-apps.json');
  writeFileSync(list, JSON.stringify([
    { Name: 'Claude', AppID: 'Test_1!Claude', Package: 'Test_1' },
    { Name: 'Другая', AppID: 'Test_2!App', Package: 'Test_2' },
  ]));
  const { app, view } = await open(userData, { ORBITA_START_APPS: list, ORBITA_APP_OPENER: probe });
  await openLauncher(view);
  const names = () => view.evaluate(async () => (await window.orbita?.desktop.listPrograms())?.map(({ name }) => name));
  const pick = async (name: string) => {
    await view.getByRole('button', { name: 'Из меню «Пуск»' }).click();
    await view.getByRole('dialog', { name: 'Программы на этом ПК' }).getByRole('button', { name }).click();
    await expect(view.getByRole('dialog').getByText(name, { exact: true })).toBeVisible();
  };
  const edit = async () => {
    await view.getByRole('button', { name: 'Действия: Claude' }).click();
    await view.getByRole('menuitem', { name: 'Изменить' }).click();
  };

  await edit();
  await pick('Другая');
  await view.getByRole('button', { name: 'Отмена' }).click();
  await expect.poll(names).toEqual(['Claude']);

  await edit();
  await pick('Другая');
  await view.getByRole('button', { name: 'Сохранить' }).click();
  await expect.poll(names).toEqual(['Другая']);

  // Поиск тоже действует только после «Сохранить».
  for (const [button, left] of [['Отмена', 'Другая'], ['Сохранить', 'Claude']] as const) {
    await edit();
    await view.getByRole('button', { name: 'Найти снова' }).click();
    await expect(view.getByRole('dialog').getByText('Claude', { exact: true })).toBeVisible();
    await view.getByRole('button', { name: button }).click();
    await expect.poll(names).toEqual([left]);
  }

  await view.getByRole('button', { name: 'Добавить ярлык' }).click();
  await view.getByText('Программа', { exact: true }).first().click();
  await pick('Другая');
  await view.getByText('Сайт', { exact: true }).click();
  await view.getByLabel('Адрес').fill('site.test');
  await view.getByRole('button', { name: 'Добавить', exact: true }).click();
  await expect(view.getByRole('dialog')).toHaveCount(0);
  await expect.poll(names).toEqual(['Claude']);
  await app.close();
});

test('«Оставаться в трее» меняется в настройках, действует сразу и сохраняется', async ({ userData }) => {
  const first = await open(userData);
  expect(await first.view.evaluate(() => window.orbita?.desktop.getCloseToTray())).toBeNull();
  await first.view.getByRole('link', { name: 'Настройки' }).click();
  const toggle = first.view.getByRole('switch', { name: 'Оставаться в трее' });
  await expect(toggle).toBeEnabled();
  await expect(toggle).not.toBeChecked();
  await first.view.getByText('Оставаться в трее', { exact: true }).click();
  await expect(toggle).toBeChecked();
  await expect.poll(() => first.view.evaluate(() => window.orbita?.desktop.getCloseToTray())).toBe(true);
  await first.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close());
  await first.view.waitForTimeout(500);
  expect(await first.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1);
  await first.view.screenshot({ path: 'test-results/electron-settings.png' });
  await first.app.close();

  const second = await open(userData);
  await second.view.getByRole('link', { name: 'Настройки' }).click();
  await expect(second.view.getByRole('switch', { name: 'Оставаться в трее' })).toBeChecked();
  await second.view.getByText('Оставаться в трее', { exact: true }).click();
  await expect.poll(() => second.view.evaluate(() => window.orbita?.desktop.getCloseToTray())).toBe(false);
  const child = second.app.process();
  await second.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close()).catch(() => undefined);
  await expect.poll(() => child.exitCode, { timeout: exitTimeout }).toBe(0);
});

test('крестик прячет в трей, второй экземпляр возвращает, выход настоящий и сохраняет набранное', async ({ userData }) => {
  writeFileSync(join(userData, 'desktop.json'), '{"closeToTray":true}');
  const { app, view } = await open(userData);
  const count = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
  await app.evaluate(({ BrowserWindow, app: main }) => {
    Object.assign(globalThis, { second: 0 });
    main.on('second-instance', () => ((globalThis as unknown as { second: number }).second += 1));
    BrowserWindow.getAllWindows()[0]?.close();
  });
  await view.waitForTimeout(500);
  expect(await count()).toBe(1);
  await expect(view.locator('main h1')).toBeVisible();

  const second = spawnSync(electronPath, ['.'], {
    env: { ...process.env, ORBITA_USER_DATA: userData, ORBITA_HIDDEN: '1' },
    timeout: 15_000,
  });
  expect(second.status).toBe(0);
  await expect.poll(() => app.evaluate(() => (globalThis as unknown as { second: number }).second)).toBe(1);
  expect(await count()).toBe(1);

  // Так заметки дописывают текст: запись в базу начинается только в pagehide.
  await view.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const request = indexedDB.open('exit-probe', 1);
        request.onupgradeneeded = () => request.result.createObjectStore('text');
        request.onsuccess = () => {
          addEventListener('pagehide', () => {
            request.result.transaction('text', 'readwrite').objectStore('text').put('набрано перед выходом', 1);
          });
          resolve();
        };
      }),
  );
  const child = app.process();
  await app.evaluate(({ app: main }) => main.quit()).catch(() => undefined);
  await expect.poll(() => child.exitCode, { timeout: exitTimeout }).toBe(0);

  const again = await open(userData);
  const saved = await again.view.evaluate(
    () =>
      new Promise((resolve) => {
        const request = indexedDB.open('exit-probe', 1);
        request.onsuccess = () => {
          const read = request.result.transaction('text').objectStore('text').get(1);
          read.onsuccess = () => resolve(read.result);
        };
      }),
  );
  expect(saved).toBe('набрано перед выходом');
  await again.app.close();
});

test('поля даты и времени русские', async ({ view }) => {
  await view.evaluate(() => {
    document.body.insertAdjacentHTML('beforeend', '<div id="probe" style="position:fixed;inset:80px auto auto 40px;z-index:99"><input type="date" value="2026-12-24"><input type="time" value="18:00"></div>');
  });
  const session = await view.context().newCDPSession(view);
  const { nodes } = await session.send('Accessibility.getFullAXTree');
  const fields = nodes.filter(({ role }) => role?.value === 'spinbutton').map(({ name }) => String(name?.value));
  await view.locator('#probe').screenshot({ path: 'test-results/electron-date.png' });
  // По-английски месяц стоял бы первым, а у времени было бы четвёртое поле AM/PM.
  expect(fields).toEqual(['День', 'Месяц', 'Год', 'Часы', 'Минуты']);
  expect(await view.evaluate(() => navigator.language)).toBe('ru');
});

test('ключи: зашифрованы на диске и переживают перезапуск', async ({ userData }) => {
  const value = 'проверочное-значение-7391';
  const first = await open(userData);
  expect(await first.view.evaluate(() => window.orbita?.secrets.isPersistent())).toBe(true);
  await first.view.evaluate((text) => window.orbita?.secrets.set('test.key', text), value);
  await first.app.close();
  expect(readFileSync(join(userData, 'secrets.json'), 'utf8')).not.toContain(value);
  const second = await open(userData);
  expect(await second.view.evaluate(() => window.orbita?.secrets.get('test.key'))).toBe(value);
  await second.app.close();
});

test('автозапуск по умолчанию выключен и включается в настройках', async ({ view }) => {
  await view.getByRole('link', { name: 'Настройки' }).click();
  const toggle = view.getByRole('switch', { name: 'Запускать вместе с Windows' });
  await expect(toggle).toBeEnabled();
  await expect(toggle).not.toBeChecked();
  await view.getByText('Запускать вместе с Windows').click();
  await expect(toggle).toBeChecked();
  expect(await view.evaluate(() => window.orbita?.desktop.getAutostart())).toBe(true);
  await toggle.scrollIntoViewIfNeeded();
  await view.screenshot({ path: 'test-results/electron-settings.png' });
});
