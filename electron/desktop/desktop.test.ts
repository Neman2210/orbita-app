// @vitest-environment node
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

const login = vi.hoisted(() => ({
  setLoginItemSettings: vi.fn(),
  getLoginItemSettings: vi.fn(),
  quit: vi.fn(),
  on: vi.fn(),
  isPackaged: true,
}));
vi.mock('electron', () => ({ app: login, dialog: {}, Menu: {}, nativeImage: {}, Tray: class {} }));

const { getAutostart, setAutostart } = await import('./autostart.ts');
const { createJsonFile } = await import('./jsonFile.ts');
const { commandFor, isProgramPath } = await import('./programs.ts');
const { matchBuiltins, parseStartApps } = await import('./startApps.ts');
const { trayMenu } = await import('./tray.ts');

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

  it('в меню трея есть окно, поведение крестика, автозапуск и настоящий выход', () => {
    const show = vi.fn();
    const menu = trayMenu(show, vi.fn());
    const labels = menu.flatMap(({ label }) => label ?? []);
    expect(labels).toEqual([
      'Открыть «Орбиту»', 'Оставаться в трее при закрытии окна', 'Запускать вместе с Windows', 'Выйти',
    ]);
    expect(menu.find(({ label }) => label === 'Запускать вместе с Windows')?.checked).toBe(false);
    const press = (label: string) => (menu.find((item) => item.label === label)?.click as (() => void) | undefined)?.();
    press('Открыть «Орбиту»');
    press('Выйти');
    expect(show).toHaveBeenCalledOnce();
    expect(login.quit).toHaveBeenCalledOnce();
  });
});
