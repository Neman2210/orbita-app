import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { deriveId } from '../../src/data/ids.ts';
import { builtinIdParts, builtinIds, type BuiltinId } from '../../src/features/launcher/builtin.ts';
import { hidden } from './env.ts';

/** Программа из меню «Пуск». `appId` это AppUserModelID, по нему Windows запускает и обычные программы, и из магазина. */
export interface StartApp {
  name: string;
  appId: string;
}

export const builtinItemId = (id: BuiltinId): string => deriveId(...builtinIdParts(id));
export const isBuiltinItem = (itemId: string): boolean => builtinIds.some((id) => builtinItemId(id) === itemId);

/** В меню «Пуск» бывают ссылки и пути. Для запуска годится только имя приложения, без кавычек и запятых. */
export const appIdSchema = z
  .string()
  .max(300)
  .regex(/^[\p{L}\p{N}_.!{}() \\-]+$/u);

const rowSchema = z.object({ Name: z.string(), AppID: z.string() });

export function parseStartApps(text: string): StartApp[] {
  const value: unknown = JSON.parse(text.replace(/^\uFEFF/, '').trim() || '[]');
  // PowerShell отдаёт единственный элемент без массива.
  return (Array.isArray(value) ? value : [value]).flatMap((row) => {
    const parsed = rowSchema.safeParse(row);
    return parsed.success ? [{ name: parsed.data.Name, appId: parsed.data.AppID }] : [];
  });
}

const known: Record<BuiltinId, { names: string[]; appId: RegExp }> = {
  claude: { names: ['claude'], appId: /^claude_\w+!/i },
  chatgpt: { names: ['chatgpt'], appId: /^openai\.chatgpt/i },
  browser: { names: ['google chrome'], appId: /^chrome$/i },
  telegram: { names: ['telegram', 'telegram desktop'], appId: /^telegram\.telegramdesktop/i },
};

/** Имя должно совпасть целиком: «Удалить Telegram» и «Claude Code» это другие программы. */
export function matchBuiltins(apps: readonly StartApp[]): Partial<Record<BuiltinId, StartApp>> {
  const usable = apps.filter(({ appId }) => appIdSchema.safeParse(appId).success);
  const found: Partial<Record<BuiltinId, StartApp>> = {};
  for (const id of builtinIds) {
    const { names, appId } = known[id];
    const named = usable.filter(({ name }) => names.includes(name.trim().toLowerCase()));
    // Сайт, установленный через Chrome как приложение, уступает настоящей программе.
    const match =
      named.find((app) => appId.test(app.appId)) ??
      named.find((app) => !app.appId.includes('_crx_')) ??
      usable.find((app) => appId.test(app.appId)) ??
      named[0];
    if (match) found[id] = match;
  }
  return found;
}

/** Только чтение списка. Команда постоянная, чужих данных в ней нет. */
const script =
  '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Get-StartApps | Select-Object Name, AppID | ConvertTo-Json -Compress';

export async function listStartApps(): Promise<StartApp[]> {
  if (hidden) {
    const { ORBITA_START_APPS } = process.env;
    return ORBITA_START_APPS ? parseStartApps(await readFile(ORBITA_START_APPS, 'utf8')) : [];
  }
  const powershell = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const text = await new Promise<string>((resolve, reject) => {
    execFile(
      powershell,
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, timeout: 20_000, maxBuffer: 4_000_000, encoding: 'utf8' },
      (error, stdout) => (error ? reject(new Error('Не удалось прочитать меню «Пуск»')) : resolve(stdout)),
    );
  });
  return parseStartApps(text);
}
