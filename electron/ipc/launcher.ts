import { join } from 'node:path';
import { app, dialog, shell, type BrowserWindow, type OpenDialogOptions } from 'electron';
import { z } from 'zod';
import type { ActionResult, BoundProgram, FailReason, Failure } from '../../src/platform/types.ts';
import { builtinIds } from '../../src/features/launcher/builtin.ts';
import { getAutostart, setAutostart } from '../desktop/autostart.ts';
import { hidden } from '../desktop/env.ts';
import { createJsonFile } from '../desktop/jsonFile.ts';
import { isExistingProgram, isProgramPath, programName, start, type Program } from '../desktop/programs.ts';
import { appIdSchema, builtinItemId, isBuiltinItem, listStartApps, matchBuiltins } from '../desktop/startApps.ts';
import { handle } from './guard.ts';

const itemId = z.uuid();

const programSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('app'), appId: appIdSchema, name: z.string().min(1) }),
  z.object({ kind: z.literal('file'), path: z.string().refine(isProgramPath) }),
]);
/** Пути живут только здесь, в профиле этого ПК: ни страница, ни синхронизация их не видят. */
const storeSchema = z.object({ programs: z.record(z.uuid(), programSchema) });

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

  /** Ищет готовые ярлыки в меню «Пуск». Выбранное вручную не трогает. Ошибка поиска оставляет прежнее. */
  async function search(): Promise<void> {
    const apps = await listStartApps();
    // Пустого меню «Пуск» не бывает: это сбой чтения, найденное раньше ещё пригодится.
    if (apps.length === 0) return;
    const found = matchBuiltins(apps);
    await file.update(({ programs }) => {
      const next: Record<string, Program> = { ...programs };
      for (const builtin of builtinIds) {
        const id = builtinItemId(builtin);
        if (next[id]?.kind === 'file') continue;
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
    const program = (await file.read()).programs[id];
    if (!program) return missing(id);
    if (program.kind === 'file' && !(await isExistingProgram(program.path))) {
      return fail('not-configured', `Файл ${programName(program)} пропал. Выбери программу заново.`);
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

  handle('launcher:get-autostart', [], getAutostart);
  handle('launcher:set-autostart', [z.boolean()], setAutostart);
}
