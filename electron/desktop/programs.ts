import { spawn } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { join, win32 } from 'node:path';
import { hidden } from './env.ts';

export type Program =
  /** Из меню «Пуск». `chosen`: выбрал владелец, поиск её не меняет. */
  | { kind: 'app'; appId: string; name: string; chosen?: boolean }
  /** Выбрана владельцем в системном окне. */
  | { kind: 'file'; path: string };

/** Только программа с диска этого ПК: не скрипт, не документ, не сетевая папка и не поток внутри файла. */
export const isProgramPath = (path: string): boolean => /^[a-z]:\\[^:*?"<>|/]+\.exe$/i.test(path);

export const isExistingProgram = async (path: string): Promise<boolean> =>
  isProgramPath(path) && (await stat(path).then((entry) => entry.isFile(), () => false));

export const programName = (program: Program): string =>
  program.kind === 'app' ? program.name : win32.basename(program.path);

/** Всегда список аргументов, никогда строка для командной оболочки. */
export function commandFor(program: Program): { file: string; args: string[]; cwd?: string } | null {
  if (program.kind === 'file') return { file: program.path, args: [], cwd: win32.dirname(program.path) };
  const args = [`shell:AppsFolder\\${program.appId}`];
  if (hidden) {
    // Проводник запустил бы настоящую программу владельца, поэтому в тестах вместо него безвредная.
    const { ORBITA_APP_OPENER } = process.env;
    return ORBITA_APP_OPENER ? { file: ORBITA_APP_OPENER, args } : null;
  }
  return { file: join(process.env.SystemRoot ?? 'C:\\Windows', 'explorer.exe'), args };
}

/** Программа живёт отдельно от «Орбиты». Ответ приходит, когда Windows создала процесс или отказала. */
export function start(program: Program): Promise<'started' | 'elevation' | 'failed'> {
  const command = commandFor(program);
  if (!command) return Promise.resolve('failed');
  return new Promise((resolve) => {
    const child = spawn(command.file, command.args, {
      cwd: command.cwd,
      detached: true,
      shell: false,
      stdio: 'ignore',
    });
    child.once('error', (error: NodeJS.ErrnoException) => {
      // Программе нужны права администратора: их может запросить только сама Windows.
      resolve(['EACCES', 'UNKNOWN'].includes(error.code ?? '') ? 'elevation' : 'failed');
    });
    child.once('spawn', () => {
      child.unref();
      resolve('started');
    });
  });
}
