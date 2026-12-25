import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { expect, test } from './helpers.ts';
import { samplePicture } from './samplePicture.ts';
import { openSpareDesktop, type SpareDesktop } from './spareDesktop.ts';

test.describe.configure({ timeout: 180_000 });

const first = 'Топ-3';
const second = 'Привычки';
const panel = 'Правка виджетов';
const hideTitle = 'Кнопка виджетов';
/** Без главного окна «Орбиты»: оно здесь обычное активное окно. */
const order = (windows: string[]) =>
  windows.filter((title) => !title.includes('Орбита') && !title.startsWith(hideTitle));

function saveWidgets(userData: string, withToday = false) {
  const item = (digit: string, widget: string, y: number) => ({
    id: `${digit.repeat(8)}-1111-4111-8111-${digit.repeat(12)}`,
    widget,
    size: 'S',
    opacity: 85,
    home: 'здесь',
    places: { здесь: { x: 40, y, width: 320, height: 200, label: '' } },
  });
  const widgets = [item('1', 'today-top3', 40), item('2', 'goals-habits', 300)];
  // Страница записана первой: её место внизу от порядка в файле не зависит.
  const items = withToday ? [{ ...item('3', 'today', 0), size: 'XL', places: {} }, ...widgets] : widgets;
  writeFileSync(join(userData, 'widgets.json'), JSON.stringify({ items }));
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

const isRemovedFile = (path: string) => {
  try {
    rmSync(path, { force: true });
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
      view.evaluate(async (what) => {
        const widgets = window.orbita?.desktop.widgets;
        if (what === 'add') await widgets?.add('today-plan', 'S', false);
        else await widgets?.setEditing(what === 'edit');
      }, action);
    for (const start of ['lower', 'raise'] as const) {
      const resting = start === 'lower' ? under : [first, second, 'стол', 'первое', 'второе'];
      await settles(desktop, start, resting, 1_000);
      await run('edit');
      await new Promise((done) => setTimeout(done, 1_500));
      const edited = order(await desktop.send('look'));
      expect(edited[0]).toBe(`${panel}*`);
      expect(edited.slice(1, 3).sort()).toEqual([`${second}*`, `${first}*`].sort());
      // Панель выше виджетов и после нажатия на виджет, и после переноса, и когда открыли другое окно.
      for (const command of [`activate ${first}`, `activate ${second}`, `open окно ${start}`] as const) {
        await desktop.send(command);
        await expect.poll(async () => order(await desktop.send('look'))[0], { message: command, timeout: 2_000 }).toBe(`${panel}*`);
      }
      const widget = browser.contexts()[0]?.pages().find((page) => page.url().includes('/widget/today-top3?'));
      await widget?.evaluate(async () => {
        const api = window.orbita?.desktop.widgetWindow;
        await api?.drag({ mode: 'move', dx: 30, dy: 40 }, false);
        await api?.drag({ mode: 'move', dx: 0, dy: 0 }, true);
      });
      expect(order(await desktop.send('look'))[0]).toBe(`${panel}*`);
      await desktop.send(`close окно ${start}`);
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

test('страница «Сегодня» всегда ниже виджетов: стол опущен и поднят, правка, Проводник, ввод текста', async ({ userData }) => {
  saveWidgets(userData, true);
  const desktop = await openSpareDesktop(userData, ['--remote-debugging-port=0']);
  const own = [first, second, 'Сегодня', 'стол'];
  const under = ['первое', 'второе', ...own];
  const raised = [...own, 'первое', 'второе'];
  try {
    await settles(desktop, 'look', under, 90_000);
    for (let round = 0; round < 3; round++) {
      await settles(desktop, 'raise', raised, 300);
      await settles(desktop, 'lower', under, 300);
    }
    await desktop.send('press');
    await settles(desktop, 'look', under, 0);
    await settles(desktop, 'restart', under, 3_000);

    const { browser, view } = await mainPage(userData);
    const pages = () => browser.contexts()[0]?.pages() ?? [];
    const today = pages().find((page) => page.url().includes('/widget/today?'));
    if (!today) throw new Error('Нет страницы «Сегодня»');
    await expect(today.locator('main')).toHaveAttribute('data-placed', 'true');
    const editing = (on: boolean) => view.evaluate((next) => window.orbita?.desktop.widgets.setEditing(next), on);
    for (const [start, resting] of [
      ['lower', under],
      ['raise', raised],
    ] as const) {
      await settles(desktop, start, resting, 1_000);
      await editing(true);
      await new Promise((done) => setTimeout(done, 1_500));
      // В правке всё поверх окон, но страница виджеты не закрывает, и нажатие на неё этого не меняет.
      expect(['3', '4']).toContain((await desktop.send('touch Сегодня'))[0]);
      const edited = order(await desktop.send('look')).slice(0, 4);
      expect([edited[0], edited[3]]).toEqual([`${panel}*`, 'Сегодня*']);
      expect(edited.slice(1, 3).sort()).toEqual([`${second}*`, `${first}*`].sort());
      await editing(false);
      await settles(desktop, 'look', resting, 1_000);
    }
    await settles(desktop, 'lower', under, 1_000);

    // Нажатие мышью Windows ни странице, ни виджету фокус не даёт и наверх их не ставит.
    for (const title of ['Сегодня', first]) expect(['3', '4']).toContain((await desktop.send(`touch ${title}`))[0]);

    // Ввод: поверх встаёт только окно карточки, страница остаётся внизу.
    // Главное окно здесь закрыто другими и кадров не рисует, поэтому нажатия без ожидания анимации.
    await view.getByRole('button', { name: 'Изменить экран' }).dispatchEvent('click');
    await view.locator('[data-widget="today-inbox"]').getByRole('button', { name: /^Размер «Разгрузи голову»/ }).dispatchEvent('click');
    await view.getByRole('menuitemcheckbox', { name: 'Средний' }).dispatchEvent('click');
    const field = today.getByRole('textbox', { name: 'Что сделать' });
    await expect(field).toBeVisible();
    const typing = 'Разгрузи голову';
    const opened: number[] = [];
    const press = async () => {
      const from = performance.now();
      await field.dispatchEvent('mousedown', { button: 0 });
      await settles(desktop, 'look', [typing, ...under], 5_000);
      opened.push(performance.now() - from);
    };
    await press();
    const card = pages().find((page) => page.url().includes('/widget/today-inbox?'));
    if (!card) throw new Error('Нет окна для ввода');
    await expect(card.getByRole('textbox', { name: 'Что сделать' })).toBeFocused();
    // Два виджета и окно для ввода: под ними страница пустая. Первый прямоугольник маски это вся страница.
    await expect(today.locator('mask rect')).toHaveCount(4);
    await card.keyboard.type('купить цветы');
    await card.keyboard.press('Enter');
    await expect(today.getByRole('button', { name: 'купить цветы' })).toBeVisible();
    await settles(desktop, `escape ${typing}`, under, 2_000);
    await expect(today.locator('mask rect')).toHaveCount(3);
    await press();
    console.warn(`Окно для ввода появилось, мс: ${opened.map(Math.round).join(', ')}`);
    await settles(desktop, `escape ${typing}`, under, 2_000);
    // Страница за всё это время не поднималась ни на миг.
    const quiet = desktop.send('watch Сегодня,второе,2000');
    await field.dispatchEvent('mousedown', { button: 0 });
    expect((await quiet)[1]).toBe('0');
    await settles(desktop, `escape ${typing}`, under, 2_000);
    await browser.close();
  } finally {
    process.kill(desktop.pid);
    await desktop.close();
  }
  await expect.poll(() => isRemoved(userData)).toBe(true);
});

test('кнопка прячет всё разом, и ничто не показывает спрятанное: стол, Проводник, правки, перезапуск', async ({ userData }) => {
  saveWidgets(userData, true);
  const rest = ['первое', 'второе'];
  const own = [first, second, 'Сегодня'];
  // Кнопка тут нужна: с ней видно весь стол целиком.
  const all = (windows: string[]) => windows.filter((title) => !title.includes('Орбита'));
  const sees = async (desktop: SpareDesktop, expected: string[], within = 5_000) =>
    expect.poll(async () => all(await desktop.send('look')), { timeout: within, intervals: [50] }).toEqual(expected);
  const find = async (userData: string) => {
    const { browser, view } = await mainPage(userData);
    const page = (id: string) => browser.contexts()[0]?.pages().find((one) => one.url().includes(`/widget/${id}?`));
    await expect.poll(() => page('hide') !== undefined).toBe(true);
    const button = page('hide');
    if (!button) throw new Error('Нет кнопки');
    return { browser, view, page, button };
  };

  let desktop = await openSpareDesktop(userData, ['--remote-debugging-port=0']);
  try {
    await sees(desktop, [...rest, hideTitle, ...own, 'стол'], 90_000);
    const { browser, view, button, page } = await find(userData);
    // Нажатие мышью фокус кнопке не даёт и наверх её не ставит.
    expect(['3', '4']).toContain((await desktop.send(`touch ${hideTitle}`))[0]);
    const press = (name: string) => button.getByRole('button', { name }).dispatchEvent('click', { detail: 1 });
    await press('Скрыть виджеты');
    const clean = [...rest, hideTitle, 'стол'];
    await sees(desktop, clean, 1_000);

    // Win+D, перезапуск Проводника, мониторы, правки из приложения.
    await desktop.send('raise');
    await sees(desktop, [hideTitle, 'стол', ...rest], 1_000);
    await desktop.send('lower');
    await sees(desktop, clean, 1_000);
    await desktop.send('restart');
    await sees(desktop, clean, 3_000);
    const quiet = desktop.send(`watch ${first},стол,3000`);
    await view.evaluate(async () => {
      const api = window.orbita?.desktop.widgets;
      await api?.setLook({ opacity: 70 });
      const widget = (await api?.get())?.widgets.find((one) => one.widget === 'today-top3');
      if (widget) await api?.update(widget.id, { size: 'M' });
      await api?.arrange();
      await api?.restore();
    });
    // Просьбы самих виджетов спрятанное тоже не поднимают.
    await page('today-top3')?.evaluate(() => window.orbita?.desktop.widgetWindow.focus());
    expect((await quiet)[1]).toBe('0');
    await sees(desktop, clean, 0);

    await press('Показать виджеты');
    await sees(desktop, [...rest, hideTitle, ...own, 'стол']);
    await expect(page('today')?.locator('main') ?? button.locator('main')).toHaveAttribute('data-placed', 'true');

    // Спрятали посреди правки: панели тоже нет. Правка при спрятанных возвращает всё.
    await view.evaluate(() => window.orbita?.desktop.widgets.setEditing(true));
    await expect.poll(async () => all(await desktop.send('look'))[0]).toBe(`${panel}*`);
    await view.evaluate(() => window.orbita?.desktop.widgets.setHidden(true));
    await sees(desktop, clean);
    await view.evaluate(() => window.orbita?.desktop.widgets.setEditing(true));
    await expect.poll(async () => all(await desktop.send('look')).slice(0, 4).sort()).toEqual([`${panel}*`, ...own.map((title) => `${title}*`)].sort());
    await view.evaluate(() => window.orbita?.desktop.widgets.setHidden(true));
    await sees(desktop, clean);
    await browser.close();
  } finally {
    process.kill(desktop.pid);
    await desktop.close();
  }

  // Приложение убили, но спрятанное так и осталось спрятанным с первой секунды.
  await expect.poll(() => isRemovedFile(join(userData, 'DevToolsActivePort')), { timeout: 10_000 }).toBe(true);
  desktop = await openSpareDesktop(userData, ['--remote-debugging-port=0']);
  try {
    const seen = new Set<string>();
    await expect
      .poll(
        async () => {
          const now = all(await desktop.send('look'));
          now.forEach((title) => seen.add(title.replace('*', '')));
          return now;
        },
        { timeout: 90_000, intervals: [20] },
      )
      .toEqual([...rest, hideTitle, 'стол']);
    expect([...seen].filter((title) => own.includes(title))).toEqual([]);
    const { browser, view, page } = await find(userData);
    expect(own.length).toBe(3);
    for (const id of ['today', 'today-top3', 'goals-habits']) expect(page(id), id).toBeUndefined();
    await view.evaluate(() => window.orbita?.desktop.widgets.setHidden(false));
    await sees(desktop, [...rest, hideTitle, ...own, 'стол'], 20_000);
    await browser.close();
  } finally {
    process.kill(desktop.pid);
    await desktop.close();
  }
  await expect.poll(() => isRemoved(userData)).toBe(true);
});

test('страница «Сегодня» одна, без виджетов: под окнами и над поднятым столом', async ({ userData }) => {
  saveWidgets(userData, true);
  const file = join(userData, 'widgets.json');
  const { items } = JSON.parse(readFileSync(file, 'utf8')) as { items: unknown[] };
  writeFileSync(file, JSON.stringify({ items: items.slice(0, 1) }));
  const desktop = await openSpareDesktop(userData);
  try {
    await settles(desktop, 'look', ['первое', 'второе', 'Сегодня', 'стол'], 90_000);
    await settles(desktop, 'raise', ['Сегодня', 'стол', 'первое', 'второе'], 300);
    await settles(desktop, 'open новое', ['новое', 'Сегодня', 'стол', 'первое', 'второе'], 300);
    await settles(desktop, 'lower', ['новое', 'первое', 'второе', 'Сегодня', 'стол'], 300);
  } finally {
    process.kill(desktop.pid);
    await desktop.close();
  }
  await expect.poll(() => isRemoved(userData)).toBe(true);
});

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
    await expect.poll(() => browser.contexts()[0]?.pages().filter((page) => page.url().includes('/widget/')).length).toBe(3);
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

test('живые обои замечены на ходу: «Стекло» без чужой картинки, «Прозрачный» плотнее; закрыли, и всё как было', async ({ userData }) => {
  saveWidgets(userData, true);
  const wallpaper = join(userData, 'wallpaper');
  writeFileSync(wallpaper, samplePicture(960, 540, () => [0, 0, 20]));
  const desktop = await openSpareDesktop(userData, ['--remote-debugging-port=0'], { ORBITA_WALLPAPER: wallpaper });
  try {
    await settles(desktop, 'look', ['первое', 'второе', first, second, 'Сегодня', 'стол'], 90_000);
    const { browser, view } = await mainPage(userData);
    const find = (id: string) => {
      const page = browser.contexts()[0]?.pages().find((one) => one.url().includes(`/widget/${id}?`));
      if (!page) throw new Error(`Нет окна ${id}`);
      return page;
    };
    const [widget, today] = [find('today-top3'), find('today')];
    const setLook = (change: { background?: 'glass' | 'clear'; clear?: number }) =>
      view.evaluate((next) => window.orbita?.desktop.widgets.setLook(next), change);
    const kind = () => view.evaluate(async () => (await window.orbita?.desktop.widgets.get())?.wallpaper);
    const style = (page: typeof view, name: string) => page.locator('main').evaluate((main, key) => main.style.getPropertyValue(key), name);

    await setLook({ background: 'glass' });
    expect(await kind()).toBe('still');
    await expect(widget.locator('canvas')).toHaveCount(1);
    await expect.poll(() => style(today, '--glass-image')).toContain('blob:');
    await expect(today.locator('mask rect')).toHaveCount(3);

    // Запустили.
    await desktop.send('live');
    await expect.poll(kind, { timeout: 20_000 }).toBe('live');
    await expect(widget.locator('canvas')).toHaveCount(0);
    await expect.poll(() => style(today, '--glass-image')).toBe('');
    await view.getByRole('link', { name: 'Настройки' }).dispatchEvent('click');
    await expect(view.getByText('Сейчас живые обои: «Стекло» показывает их без размытия.')).toBeVisible();

    // На тёмной картинке Windows «Прозрачный» был бы тонким, но она закрыта живой.
    await setLook({ background: 'clear' });
    for (const page of [widget, today]) await expect.poll(() => style(page, '--backing')).toBe('65%');
    const warning = view.getByText('Ниже 65% текст на светлых обоях может не читаться.');
    await expect(warning).toHaveCount(0);
    await setLook({ clear: 40 });
    for (const page of [widget, today]) await expect.poll(() => style(page, '--backing')).toBe('40%');
    await expect(warning).toBeVisible();
    await setLook({ clear: 20 });

    // Закрыли: плотность снова по картинке Windows.
    await desktop.send('still');
    await expect.poll(kind, { timeout: 10_000 }).toBe('still');
    await expect(warning).toHaveCount(0);
    await setLook({ background: 'glass' });
    await expect(widget.locator('canvas')).toHaveCount(1);
    await browser.close();
  } finally {
    process.kill(desktop.pid);
    await desktop.close();
  }
  await expect.poll(() => isRemoved(userData)).toBe(true);
});
