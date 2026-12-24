import { execFileSync } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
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
  // Процессы Chromium после убитого главного ещё секунду держат профиль.
  const remove = () => {
    try {
      rmSync(userData, { recursive: true, force: true });
      return true;
    } catch {
      return false;
    }
  };
  await expect.poll(remove).toBe(true);
});
