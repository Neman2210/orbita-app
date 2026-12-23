// @vitest-environment node
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { InstalledProgram } from '../../src/platform/types.ts';
import type { StartApp } from '../desktop/startApps.ts';

type Handler = (...args: unknown[]) => unknown;
const handlers = vi.hoisted(() => new Map<string, Handler>());
const state = vi.hoisted(() => ({ folder: '' }));
const listStartApps = vi.hoisted(() => vi.fn<() => Promise<StartApp[]>>());

vi.mock('electron', () => ({ app: { getPath: () => state.folder, isPackaged: true, on: vi.fn() }, dialog: {}, shell: {} }));
vi.mock('./guard.ts', () => ({ handle: (channel: string, _args: unknown, run: Handler) => handlers.set(channel, run) }));
vi.mock('../desktop/startApps.ts', async (load) => ({ ...(await load<object>()), listStartApps }));

const { registerLauncher } = await import('./launcher.ts');
const call = (channel: string, ...args: unknown[]) => Promise.resolve(handlers.get(`launcher:${channel}`)?.(...args));
const id = 'b3f1c1de-8f0a-4c5e-9d57-0d4a1a2b3c4d';
const other = 'c3f1c1de-8f0a-4c5e-9d57-0d4a1a2b3c4d';

beforeEach(async () => {
  state.folder = await mkdtemp(join(tmpdir(), 'orbita-launcher-'));
  listStartApps.mockReset().mockResolvedValue([]);
});
afterEach(() => rm(state.folder, { recursive: true, force: true }));

it('неверная запись в файле не обнуляет остальные связки', async () => {
  const programs = {
    [id]: { kind: 'app', appId: 'A!App', name: 'Целая' },
    [other]: { kind: 'file', path: 'C:\\a.bat' },
    мусор: { kind: 'app', appId: 'B!App', name: 'Без id' },
  };
  await writeFile(join(state.folder, 'launcher.json'), JSON.stringify({ programs }));
  registerLauncher(() => null);
  expect(await call('list-programs')).toEqual([{ itemId: id, name: 'Целая' }]);
});

it('из двух списков действует запрошенный последним, даже если прежний прочитался позже', async () => {
  registerLauncher(() => null);
  await call('list-programs');
  let finishFirst: (apps: StartApp[]) => void = () => undefined;
  listStartApps
    .mockImplementationOnce(() => new Promise((resolve) => (finishFirst = resolve)))
    .mockResolvedValueOnce([{ name: 'Новый', appId: 'N!App' }]);
  const first = call('list-installed') as Promise<InstalledProgram[]>;
  const [fresh] = (await call('list-installed')) as InstalledProgram[];
  finishFirst([{ name: 'Старый', appId: 'S!App' }]);
  const [stale] = await first;
  await expect(call('bind-installed', id, stale?.id)).rejects.toThrow('в списке нет');
  expect(await call('bind-installed', id, fresh?.id)).toEqual({ itemId: id, name: 'Новый' });
  // Черновой выбор окна переносится на ярлык по id чернового.
  expect(await call('bind-installed', other, id)).toEqual({ itemId: other, name: 'Новый' });
});
