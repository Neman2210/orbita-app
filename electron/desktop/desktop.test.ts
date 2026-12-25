// @vitest-environment node
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import type { BrowserWindow } from 'electron';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

const files = vi.hoisted(() => ({ realpath: undefined as string | undefined }));
const icon = vi.hoisted(() => ({ broken: false }));
const login = vi.hoisted(() => ({
  setLoginItemSettings: vi.fn(),
  getLoginItemSettings: vi.fn(),
  quit: vi.fn(),
  on: vi.fn(),
  isPackaged: true,
  getPath: vi.fn(() => ''),
}));
vi.mock('electron', () => ({
  app: login,
  dialog: {},
  Menu: { buildFromTemplate: () => ({}) },
  nativeImage: { createFromPath: () => ({ resize: () => ({}) }) },
  Tray: class {
    constructor() {
      if (icon.broken) throw new Error('нет места для значка');
    }
    setToolTip() {}
    setContextMenu() {}
    on() {}
    destroy() {}
  },
}));
vi.mock('node:fs/promises', async (load) => {
  const real = await load<{ realpath: (path: string) => Promise<string> }>();
  return { ...real, realpath: (path: string) => (files.realpath ? Promise.resolve(files.realpath) : real.realpath(path)) };
});

const { getAutostart, setAutostart } = await import('./autostart.ts');
const { createJsonFile } = await import('./jsonFile.ts');
const { setCloseToTray, watchClosing } = await import('./closing.ts');
const { commandFor, isExistingProgram, isProgramPath } = await import('./programs.ts');
const { matchBuiltins, parseStartApps } = await import('./startApps.ts');
const { initTray, setWidgetsItem, trayMenu } = await import('./tray.ts');

describe('файл main', () => {
  const schema = z.object({ count: z.number() });
  let folder: string;
  let path: string;
  const open = () => createJsonFile(path, schema, { count: 0 });

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'orbita-json-'));
    path = join(folder, 'data.json');
  });
  afterEach(() => rm(folder, { recursive: true, force: true }));

  it('одновременные правки не затирают друг друга', async () => {
    const file = open();
    await Promise.all(Array.from({ length: 20 }, () => file.update(({ count }) => ({ count: count + 1 }))));
    expect(await open().read()).toEqual({ count: 20 });
  });

  it('битый файл восстанавливается из копии и откладывается', async () => {
    await open().update(() => ({ count: 7 }));
    await writeFile(path, '{"count": 7');
    expect(await open().read()).toEqual({ count: 7 });
    expect(await readFile(`${path}.broken`, 'utf8')).toBe('{"count": 7');
    // Без копии тоже не падает, и писать можно дальше.
    await rm(`${path}.bak`);
    await writeFile(path, 'мусор');
    const file = open();
    expect(await file.read()).toEqual({ count: 0 });
    await file.update(() => ({ count: 1 }));
    expect(await open().read()).toEqual({ count: 1 });
  });

  it('ошибка не выдаёт путь профиля', async () => {
    await mkdir(path);
    const error = await open().update(() => ({ count: 1 })).then(() => '', String);
    expect(error).toContain('Не удалось прочитать или сохранить');
    expect(error).not.toContain('orbita-json-');
  });

  it('обрыв записи оставляет прежнее значение', async () => {
    await open().update(() => ({ count: 3 }));
    // Питание пропало посреди записи черновика: до переименования дело не дошло.
    await writeFile(`${path}.tmp`, '{"cou');
    expect(await open().read()).toEqual({ count: 3 });
    await open().update(({ count }) => ({ count: count + 1 }));
    expect(await open().read()).toEqual({ count: 4 });
    await expect(stat(`${path}.tmp`)).rejects.toThrow();
  });
});

describe('поиск в меню «Пуск»', () => {
  it('находит четыре программы и не путает их с похожими', () => {
    const apps = [
      { name: 'Claude', appId: 'Chrome._crx_abcd' },
      { name: 'Claude', appId: 'Claude_x1!Claude' },
      { name: 'Claude Code', appId: 'Claude.Code' },
      { name: 'ChatGPT', appId: 'OpenAI.Codex_x1!App' },
      { name: 'Google Chrome', appId: 'Chrome' },
      { name: 'Удалить Telegram', appId: 'C:\\T\\unins000.exe' },
      { name: 'Telegram', appId: 'Telegram.TelegramDesktop' },
    ];
    expect(matchBuiltins(apps)).toEqual({ claude: apps[1], chatgpt: apps[3], browser: apps[4], telegram: apps[6] });
  });

  it('читает ответ PowerShell: пусто, один элемент, список', () => {
    expect(parseStartApps('')).toEqual([]);
    expect(parseStartApps('\uFEFF{"Name":"А","AppID":"P_1!a","Package":"P_1"}')).toEqual([{ name: 'А', appId: 'P_1!a' }]);
    expect(parseStartApps('[{"Name":"А","AppID":"P!a","Package":"P"},{"Name":null,"AppID":"b"}]')).toHaveLength(1);
  });

  it('оставляет Microsoft Store и .exe, даже с аргументами, остальное отсеивает', () => {
    const row = (Name: string, AppID: string, Target?: string, Arguments?: string, Package?: string) => ({ Name, AppID, Target, Arguments, Package });
    const rows = [
      row('Store', 'P_1!App', undefined, undefined, 'P_1'),
      row('Discord', 'com.squirrel.Discord', 'C:\\D\\Update.exe', '--processStart Discord.exe'),
      row('Notepad++', '{6D80-A}\\Notepad++\\notepad++.exe', 'C:\\N\\notepad++.exe'),
      row('PowerShell', 'Ps', 'C:\\W\\powershell.exe', ' '),
      row('Скрипт', 'a', 'C:\\a.bat'),
      row('Документ', 'b', 'C:\\a.pdf'),
      row('Консоль', 'c', 'C:\\W\\CMD.exe', '/c x'),
      row('Удалить', 'd', 'C:\\W\\msiexec.exe', '/x {1}'),
      row('Сеть', 'e', '\\\\srv\\a.exe'),
      row('Сайт', 'https://evil.test/', 'C:\\a.exe'),
      row('Кавычки', 'a",b', 'C:\\a.exe'),
      row('Без цели', 'f'),
    ];
    expect(parseStartApps(JSON.stringify(rows)).map(({ name }) => name)).toEqual(['Store', 'Discord', 'Notepad++', 'PowerShell']);
  });
});

it('программой считается только .exe на диске этого ПК', () => {
  expect(isProgramPath('C:\\Program Files\\Моя программа\\app.EXE')).toBe(true);
  for (const path of [
    'C:\\a.bat', 'C:\\a.cmd', 'C:\\a.ps1', 'C:\\a.lnk', 'C:\\a.msi', 'C:\\a.exe.js', 'C:\\a.txt:b.exe',
    '\\\\server\\share\\a.exe', 'a.exe', 'C:a.exe', 'C:/a.exe', 'C:\\a.exe" /c',
  ]) {
    expect(isProgramPath(path), path).toBe(false);
  }
});

it('подключённый сетевой диск не считается диском этого ПК', async () => {
  const own = process.execPath;
  expect(await isExistingProgram(own)).toBe(true);
  files.realpath = '\\\\server\\share\\node.exe';
  expect(await isExistingProgram(own)).toBe(false);
  files.realpath = undefined;
});

describe('крестик', () => {
  let folder: string;
  const press = (events: EventEmitter) => {
    const event = { preventDefault: vi.fn() };
    events.emit('close', event);
    return event.preventDefault.mock.calls.length > 0;
  };
  const makeWindow = () => {
    const events = Object.assign(new EventEmitter(), { webContents: new EventEmitter(), hide: vi.fn() });
    watchClosing(events as unknown as BrowserWindow);
    return events;
  };

  // Файл настроек открывается один раз за жизнь приложения, поэтому и папка одна.
  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), 'orbita-closing-'));
    login.getPath.mockReturnValue(folder);
    login.getLoginItemSettings.mockReturnValue({ openAtLogin: false, launchItems: [] });
  });
  afterEach(() => {
    icon.broken = false;
    vi.restoreAllMocks();
  });
  afterAll(() => rm(folder, { recursive: true, force: true }));

  it('без значка в трее закрывает приложение, а не прячет окно навсегда', async () => {
    icon.broken = true;
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await initTray(() => undefined)).toBe(false);
    await setCloseToTray(true);
    expect(press(makeWindow())).toBe(false);
  });

  it('после отменённого выключения Windows прячет окно, при настоящем не мешает', async () => {
    expect(await initTray(() => undefined)).toBe(true);
    await setCloseToTray(true);
    const window = makeWindow();
    window.emit('query-session-end');
    expect(press(window)).toBe(true);
    expect(window.hide).toHaveBeenCalledOnce();
    window.emit('session-end');
    expect(press(window)).toBe(false);
  });
});

it('команда это файл и отдельные аргументы', () => {
  const app = commandFor({ kind: 'app', appId: 'X!App', name: 'X' });
  expect(app?.file).toMatch(/\\explorer\.exe$/i);
  expect(app?.args).toEqual(['shell:AppsFolder\\X!App']);
  expect(commandFor({ kind: 'file', path: 'C:\\a b\\c.exe' })).toEqual({ file: 'C:\\a b\\c.exe', args: [], cwd: 'C:\\a b' });
});

describe('автозапуск и трей', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    login.isPackaged = true;
    login.getLoginItemSettings.mockReturnValue({ openAtLogin: false, launchItems: [] });
  });

  it('включается с признаком тихого запуска, из папки разработки отказывается', () => {
    setAutostart(true);
    expect(login.setLoginItemSettings).toHaveBeenCalledExactlyOnceWith({
      openAtLogin: true, enabled: true, name: 'app.orbita.desktop', args: ['--autostart'],
    });
    login.isPackaged = false;
    expect(() => setAutostart(true)).toThrow();
    expect(login.setLoginItemSettings).toHaveBeenCalledOnce();
  });

  it('выключенный в диспетчере задач считается выключенным', () => {
    login.getLoginItemSettings.mockReturnValue({ openAtLogin: true, launchItems: [{ name: 'app.orbita.desktop', enabled: false }] });
    expect(getAutostart()).toBe(false);
    login.getLoginItemSettings.mockReturnValue({ openAtLogin: true, launchItems: [] });
    expect(getAutostart()).toBe(true);
  });

  it('скрыть и показать виджеты можно из трея, пока они есть', () => {
    const toggle = vi.fn();
    const find = (label: string) => trayMenu(vi.fn(), vi.fn()).find((item) => item.label === label);
    setWidgetsItem({ hidden: false, toggle });
    (find('Скрыть виджеты')?.click as (() => void) | undefined)?.();
    expect(toggle).toHaveBeenCalledOnce();
    setWidgetsItem({ hidden: true, toggle });
    expect(find('Показать виджеты')).toBeDefined();
    expect(find('Скрыть виджеты')).toBeUndefined();
    setWidgetsItem(null);
    expect(find('Показать виджеты')).toBeUndefined();
  });

  it('в меню трея есть окно, поведение крестика, автозапуск и настоящий выход', () => {
    const show = vi.fn();
    const menu = trayMenu(show, vi.fn());
    const labels = menu.flatMap(({ label }) => label ?? []);
    expect(labels).toEqual([
      'Открыть «Орбиту»', 'Виджеты на рабочем столе', 'Оставаться в трее при закрытии окна', 'Запускать вместе с Windows', 'Выйти',
    ]);
    expect(menu.find(({ label }) => label === 'Запускать вместе с Windows')?.checked).toBe(false);
    const press = (label: string) => (menu.find((item) => item.label === label)?.click as (() => void) | undefined)?.();
    press('Открыть «Орбиту»');
    press('Выйти');
    expect(show).toHaveBeenCalledOnce();
    expect(login.quit).toHaveBeenCalledOnce();
  });
});
