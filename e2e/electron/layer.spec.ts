import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { expect, test } from './helpers.ts';
import { openSpareDesktop, type SpareDesktop } from './spareDesktop.ts';

test.describe.configure({ timeout: 180_000 });

const first = 'Топ-3';
const second = 'Привычки';
/** Без главного окна «Орбиты»: оно здесь обычное активное окно. */
const order = (windows: string[]) =>
  windows.filter((title) => !title.includes('Орбита'));

function saveWidgets(userData: string) {
  const item = (digit: string, widget: string, y: number) => ({
    id: `${digit.repeat(8)}-1111-4111-8111-${digit.repeat(12)}`,
    widget,
    size: 'S',
    opacity: 85,
    home: 'здесь',
    places: { здесь: { x: 40, y, width: 320, height: 200, label: '' } },
  });
  writeFileSync(join(userData, 'widgets.json'), JSON.stringify({ items: [item('1', 'today-top3', 40), item('2', 'goals-habits', 300)] }));
}

/** Ждёт нужного порядка и возвращает, за сколько он наступил. */
async function settles(desktop: SpareDesktop, command: Parameters<SpareDesktop['send']>[0], expected: string[], within: number) {
  const from = performance.now();
  let seen = order(await desktop.send(command));
  while (seen.join() !== expected.join()) {
    if (performance.now() - from > within) break;
    seen = order(await desktop.send('look'));
  }
  const took = performance.now() - from;
  expect(seen, `${command}, ${Math.round(took)} мс`).toEqual(expected);
  return took;
}

/** Помощники, которых запустило это приложение. Списку программ тоже нужен PowerShell, он не считается. */
const helpersOf = (pid: number) =>
  execFileSync(
    'powershell.exe',
    ['-NoProfile', '-Command', `@(Get-CimInstance Win32_Process -Filter "ParentProcessId=${pid} AND CommandLine LIKE '%OrbitaLayer%'").ProcessId`],
    { windowsHide: true, encoding: 'utf8' },
  )
    .split(/\s+/)
    .filter(Boolean)
    .map(Number);

/** Процессы Chromium после убитого главного ещё секунду держат профиль. */
const isRemoved = (userData: string) => {
  try {
    rmSync(userData, { recursive: true, force: true });
    return true;
  } catch {
    return false;
  }
};

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** «Показать рабочий стол» на отдельном столе Windows, который не выводится на экран. */
test('виджеты под окнами, а с поднятым рабочим столом над ним; помощник один и не переживает приложение', async ({ userData }) => {
  saveWidgets(userData);
  const desktop = await openSpareDesktop(userData);
  let helpers: number[] = [];
  try {
    const under = [first, second, 'стол'];
    await settles(desktop, 'look', ['первое', 'второе', ...under], 90_000);
    helpers = helpersOf(desktop.pid);
    expect(helpers).toHaveLength(1);

    // Win+D и обратно, несколько раз. Прежняя проверка раз в секунду сюда не укладывается.
    await settles(desktop, 'lower', ['первое', 'второе', ...under], 1_000);
    const times: number[] = [];
    for (let round = 0; round < 4; round++) {
      times.push(await settles(desktop, 'raise', [first, second, 'стол', 'первое', 'второе'], 300));
      times.push(await settles(desktop, 'lower', ['первое', 'второе', ...under], 300));
      await new Promise((done) => setTimeout(done, 200 * round));
    }
    console.warn(`Виджеты после подъёма и опускания стола, мс: ${times.map(Math.round).join(', ')}`);

    // Пока стол поднят, проверка идёт каждые 0,1 с: виджеты возвращаются и без сообщения от Windows.
    await settles(desktop, 'raise', [first, second, 'стол', 'первое', 'второе'], 300);
    await new Promise((done) => setTimeout(done, 1_200));
    for (let round = 0; round < 3; round++) {
      await settles(desktop, 'cover', [first, second, 'стол', 'первое', 'второе'], 400);
      await new Promise((done) => setTimeout(done, 300));
    }
    await settles(desktop, 'lower', ['первое', 'второе', ...under], 300);

    // Нажатие на видимый край рабочего стола виджеты не поднимает.
    await desktop.send('press');
    await new Promise((done) => setTimeout(done, 1_200));
    await settles(desktop, 'look', ['первое', 'второе', ...under], 0);

    // Окно поверх всех (панель задач, «Пуск») и окно, открытое на поднятом столе, остаются над виджетами.
    await desktop.send('topmost панель');
    await settles(desktop, 'raise', ['панель*', first, second, 'стол', 'первое', 'второе'], 300);
    await settles(desktop, 'open новое', ['панель*', 'новое', first, second, 'стол', 'первое', 'второе'], 300);
    await new Promise((done) => setTimeout(done, 1_200));
    await settles(desktop, 'look', ['панель*', 'новое', first, second, 'стол', 'первое', 'второе'], 0);
    await settles(desktop, 'lower', ['панель*', 'новое', 'первое', 'второе', ...under], 300);

    // Проводник перезапустился.
    await settles(desktop, 'restart', ['панель*', 'новое', 'первое', 'второе', ...under], 3_000);
    await settles(desktop, 'raise', ['панель*', first, second, 'стол', 'новое', 'первое', 'второе'], 300);
    await settles(desktop, 'lower', ['панель*', 'новое', 'первое', 'второе', ...under], 300);
  } finally {
    // Как при падении: приложение ничего не успевает сделать.
    process.kill(desktop.pid);
    await desktop.close();
  }
  await expect.poll(() => helpers.some(isAlive), { timeout: 5_000 }).toBe(false);
  await expect.poll(() => isRemoved(userData)).toBe(true);
});

test('правка поднимает виджеты над окнами, «Готово» возвращает вниз, новый виджет сразу встаёт под окна', async ({ userData }) => {
  saveWidgets(userData);
  const desktop = await openSpareDesktop(userData, ['--remote-debugging-port=0']);
  const under = ['первое', 'второе', first, second, 'стол'];
  try {
    await settles(desktop, 'look', under, 90_000);
    const port = readFileSync(join(userData, 'DevToolsActivePort'), 'utf8').split('\n')[0] ?? '';
    const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    const view = browser.contexts()[0]?.pages().find((page) => !page.url().includes('/widget/'));
    if (!view) throw new Error('Нет главного окна');
    const run = (action: 'edit' | 'done' | 'add') =>
      view.evaluate((what) => {
        const widgets = window.orbita?.desktop.widgets;
        return what === 'add' ? widgets?.add('today-plan', 'S') : widgets?.setEditing(what === 'edit');
      }, action);
    for (const start of ['lower', 'raise'] as const) {
      const resting = start === 'lower' ? under : [first, second, 'стол', 'первое', 'второе'];
      await settles(desktop, start, resting, 1_000);
      await run('edit');
      await new Promise((done) => setTimeout(done, 1_500));
      const edited = order(await desktop.send('look'));
      expect(edited.slice(0, 2).sort()).toEqual([`${second}*`, `${first}*`].sort());
      await run('done');
      await settles(desktop, 'look', resting, 1_000);
    }
    await settles(desktop, 'lower', under, 1_000);
    await run('add');
    await settles(desktop, 'look', ['первое', 'второе', first, second, 'План дня', 'стол'], 10_000);
    await browser.close();
  } finally {
    process.kill(desktop.pid);
    await desktop.close();
  }
  await expect.poll(() => isRemoved(userData)).toBe(true);
});

/** Главное окно приложения, запущенного на отдельном столе. */
async function mainPage(userData: string) {
  const file = join(userData, 'DevToolsActivePort');
  await expect.poll(() => existsSync(file) && readFileSync(file, 'utf8').includes('\n'), { timeout: 60_000 }).toBe(true);
  const port = readFileSync(file, 'utf8').split('\n')[0] ?? '';
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  const find = () => browser.contexts()[0]?.pages().find((page) => page.url().startsWith('app:') && !page.url().includes('/widget/'));
  await expect.poll(() => find() !== undefined).toBe(true);
  const view = find();
  if (!view) throw new Error('Нет главного окна');
  return { browser, view };
}

test('помощник не запускается: виджетов на столе нет и сказано почему; запустился: они сразу под окнами', async ({ userData }) => {
  saveWidgets(userData);
  // Сначала такой программы нет, потом вместо папки появляется ссылка на настоящий PowerShell.
  const shell = join(userData, 'shell');
  const desktop = await openSpareDesktop(userData, ['--remote-debugging-port=0'], { ORBITA_WIDGET_SHELL: join(shell, 'powershell.exe') });
  try {
    const { browser, view } = await mainPage(userData);
    await view.getByRole('link', { name: 'Настройки' }).click();
    const message = view.getByText('Виджеты пока не могут появиться: Windows не дала запустить помощника.');
    await expect(message).toBeVisible({ timeout: 60_000 });
    // Страницы виджетов загружены, а окна всё равно не показаны.
    await expect.poll(() => browser.contexts()[0]?.pages().filter((page) => page.url().includes('/widget/')).length).toBe(2);
    await new Promise((done) => setTimeout(done, 3_000));
    await settles(desktop, 'look', ['первое', 'второе', 'стол'], 0);

    symlinkSync(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0'), shell, 'junction');
    await settles(desktop, 'look', ['первое', 'второе', first, second, 'стол'], 90_000);
    await expect(message).toHaveCount(0);
    await browser.close();
  } finally {
    // Ссылку убираем первой: уборка профиля не должна идти по ней в папку Windows.
    if (existsSync(shell)) rmdirSync(shell);
    process.kill(desktop.pid);
    await desktop.close();
  }
  await expect.poll(() => isRemoved(userData)).toBe(true);
});

test('переменная LIB с несуществующей папкой помощнику не мешает', async ({ userData }) => {
  saveWidgets(userData);
  const desktop = await openSpareDesktop(userData, [], { LIB: join(userData, 'нет-такой-папки') });
  try {
    await settles(desktop, 'look', ['первое', 'второе', first, second, 'стол'], 45_000);
  } finally {
    process.kill(desktop.pid);
    await desktop.close();
  }
  await expect.poll(() => isRemoved(userData)).toBe(true);
});
