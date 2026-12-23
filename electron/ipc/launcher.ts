import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { app, dialog, shell, type BrowserWindow, type OpenDialogOptions } from 'electron';
import { z } from 'zod';
import type { ActionResult, BoundProgram, FailReason, Failure } from '../../src/platform/types.ts';
import { builtinIds } from '../../src/features/launcher/builtin.ts';
import { getAutostart, setAutostart } from '../desktop/autostart.ts';
import { getCloseToTray, setCloseToTray } from '../desktop/closing.ts';
import { hidden } from '../desktop/env.ts';
import { createJsonFile } from '../desktop/jsonFile.ts';
import { isExistingProgram, isProgramPath, programName, start, type Program } from '../desktop/programs.ts';
import { appIdSchema, builtinItemId, isBuiltinItem, listStartApps, matchBuiltins, type StartApp } from '../desktop/startApps.ts';
import { handle } from './guard.ts';

const itemId = z.uuid();

const programSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('app'), appId: appIdSchema, name: z.string().min(1), chosen: z.boolean().optional() }),
  z.object({ kind: z.literal('file'), path: z.string().refine(isProgramPath) }),
]);
/** Пути живут только здесь, в профиле этого ПК: ни страница, ни синхронизация их не видят. */
const storeSchema = z.object({
  // Одна испорченная связка пропадает одна, остальные остаются.
  programs: z.record(z.string(), z.unknown()).transform((rows) =>
    Object.fromEntries(
      Object.entries(rows).flatMap(([id, row]) => {
        const parsed = programSchema.safeParse(row);
        return itemId.safeParse(id).success && parsed.success ? [[id, parsed.data] as const] : [];
      }),
    ),
  ),
});

const fail = (reason: FailReason, message: string): Failure => ({ ok: false, reason, message });

/** Ссылка с логином внутри чаще всего маскирует чужой сайт: https://google.com@evil.test */
const webUrl = z
  .url({ protocol: /^https?$/ })
  .max(4_000)
  .refine((url) => {
    const { username, password } = new URL(url);
    return !username && !password;
  });

export function registerLauncher(getWindow: () => BrowserWindow | null): void {
  const file = createJsonFile(join(app.getPath('userData'), 'launcher.json'), storeSchema, { programs: {} });

  /** Что есть в меню «Пуск» сейчас. `undefined`: прочитать ещё не удалось. */
  let present: ReadonlySet<string> | undefined;
  async function readStartMenu(): Promise<StartApp[]> {
    const apps = await listStartApps();
    if (apps.length > 0) present = new Set(apps.map(({ appId }) => appId));
    return apps;
  }

  /** Ищет готовые ярлыки в меню «Пуск». Выбранное вручную не трогает. Ошибка поиска оставляет прежнее. */
  async function search(): Promise<void> {
    const apps = await readStartMenu();
    // Пустого меню «Пуск» не бывает: это сбой чтения, найденное раньше ещё пригодится.
    if (apps.length === 0) return;
    const found = matchBuiltins(apps);
    await file.update(({ programs }) => {
      const next: Record<string, Program> = { ...programs };
      for (const builtin of builtinIds) {
        const id = builtinItemId(builtin);
        const current = next[id];
        if (current && (current.kind === 'file' || current.chosen)) continue;
        const match = found[builtin];
        if (match) next[id] = { kind: 'app', ...match };
        else delete next[id];
      }
      return { programs: next };
    });
  }

  let searching: Promise<void> | undefined;
  const refresh = () =>
    (searching ??= search()
      .catch(() => console.error('Поиск программ в меню «Пуск» не удался'))
      .finally(() => (searching = undefined)));

  void refresh();

  const missing = (id: string): Failure =>
    isBuiltinItem(id)
      ? fail('not-configured', 'Программа на этом ПК не найдена. Выбери её вручную.')
      : fail('not-found', 'Для этого ярлыка на этом ПК не выбрана программа.');

  handle('launcher:open-url', [webUrl], async (url): Promise<ActionResult> => {
    try {
      await shell.openExternal(url);
      return { ok: true };
    } catch {
      return fail('failed', 'Windows не смогла открыть ссылку.');
    }
  });

  handle('launcher:open-item', [itemId], async (id): Promise<ActionResult> => {
    // Программу могли удалить: Проводник вместо неё открыл бы папку.
    await searching;
    let program = (await file.read()).programs[id];
    if (!program) return missing(id);
    if (program.kind === 'file' && !(await isExistingProgram(program.path))) {
      return fail('not-configured', `Файл ${programName(program)} пропал. Выбери программу заново.`);
    }
    if (program.kind === 'app' && present && !present.has(program.appId)) {
      // Программа могла обновиться и сменить имя в меню, пока «Орбита» открыта.
      await refresh();
      program = (await file.read()).programs[id];
      if (!program) return missing(id);
      if (program.kind === 'app' && !present.has(program.appId)) {
        return fail('not-configured', `${programName(program)} больше нет в меню «Пуск». Выбери программу заново.`);
      }
    }
    const result = await start(program);
    if (result === 'started') return { ok: true };
    if (result === 'elevation' && program.kind === 'file' && !hidden && !(await shell.openPath(program.path))) {
      return { ok: true };
    }
    return fail('failed', `Windows не смогла запустить ${programName(program)}.`);
  });

  handle('launcher:pick-program', [itemId], async (id): Promise<BoundProgram | null> => {
    const options: OpenDialogOptions = {
      title: 'Выбери программу',
      buttonLabel: 'Выбрать',
      defaultPath: process.env.ProgramFiles,
      filters: [{ name: 'Программы', extensions: ['exe'] }],
      properties: ['openFile', 'dontAddToRecent'],
    };
    const window = getWindow();
    const { canceled, filePaths } = await (window
      ? dialog.showOpenDialog(window, options)
      : dialog.showOpenDialog(options));
    const path = filePaths[0];
    if (canceled || !path) return null;
    // Фильтр окна обходится вводом имени вручную, поэтому проверяем ещё раз.
    if (!(await isExistingProgram(path))) throw new Error('Это не программа');
    const program: Program = { kind: 'file', path };
    await file.update(({ programs }) => ({ programs: { ...programs, [id]: program } }));
    return { itemId: id, name: programName(program) };
  });

  /** Последний показанный список: временный id и программа. Страница получает только id и имя. */
  let offered = new Map<string, StartApp>();
  let request = 0;
  handle('launcher:list-installed', [], async () => {
    const own = ++request;
    const apps = await readStartMenu();
    apps.sort((a, b) => a.name.localeCompare(b.name, 'ru'));
    const list = new Map(apps.map((app) => [randomUUID() as string, app]));
    // Прежний запрос мог прочитаться позже нового.
    if (own === request) offered = list;
    return [...list].map(([id, { name }]) => ({ id, name }));
  });
  handle('launcher:bind-installed', [itemId, z.uuid()], async (id, programId) => {
    const app = offered.get(programId);
    const program: Program | undefined = app
      ? { kind: 'app', ...app, chosen: true }
      : (await file.read()).programs[programId];
    if (!program) throw new Error('Такой программы в списке нет');
    await file.update(({ programs }) => ({ programs: { ...programs, [id]: program } }));
    return { itemId: id, name: programName(program) };
  });

  handle('launcher:list-programs', [], async () => {
    await searching;
    const { programs } = await file.read();
    return Object.entries(programs).map(([id, program]) => ({ itemId: id, name: programName(program) }));
  });

  handle('launcher:forget-program', [itemId], async (id) => {
    await file.update(({ programs }) => {
      const next = { ...programs };
      delete next[id];
      return { programs: next };
    });
    // Для готового ярлыка «забыть» значит снова искать самому.
    if (isBuiltinItem(id)) await refresh();
  });

  handle('desktop:get-close-to-tray', [], getCloseToTray);
  handle('desktop:set-close-to-tray', [z.boolean()], setCloseToTray);
  handle('launcher:get-autostart', [], getAutostart);
  handle('launcher:set-autostart', [z.boolean()], setAutostart);
}
