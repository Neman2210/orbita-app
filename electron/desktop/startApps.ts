import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join, win32 } from 'node:path';
import { z } from 'zod';
import { deriveId } from '../../src/data/ids.ts';
import { builtinIdParts, builtinIds, type BuiltinId } from '../../src/features/launcher/builtin.ts';
import { hidden } from './env.ts';
import { isProgramPath } from './programs.ts';

/** Программа из меню «Пуск». `appId` это AppUserModelID, по нему Windows запускает и обычные программы, и из магазина. */
export interface StartApp {
  name: string;
  appId: string;
}

export const builtinItemId = (id: BuiltinId): string => deriveId(...builtinIdParts(id));
export const isBuiltinItem = (itemId: string): boolean => builtinIds.some((id) => builtinItemId(id) === itemId);

/** Имя приложения уходит Проводнику одним аргументом, поэтому без кавычек, запятых и адресов сайтов. */
export const appIdSchema = z
  .string()
  .max(300)
  .regex(/^[\p{L}\p{N}_.!{}()[\]+&'@#~= \\-]+$/u);

const text = z.string().nullish();
const rowSchema = z.object({ Name: z.string().trim().min(1), AppID: z.string(), Package: text, Target: text, Arguments: text });

/** Сами по себе безобидны, но с аргументами выполняют что угодно: сценарий, удаление, чужую библиотеку. */
const hosts = ['cmd', 'powershell', 'pwsh', 'wscript', 'cscript', 'mshta', 'rundll32', 'regsvr32', 'msiexec'];

/** Те же правила, что у выбора файла: приложение Microsoft Store или .exe на диске этого ПК. */
function isAllowed({ AppID, Package, Target, Arguments }: z.output<typeof rowSchema>): boolean {
  if (!appIdSchema.safeParse(AppID).success) return false;
  if (!Target) return Boolean(Package) && AppID.includes('!');
  if (!isProgramPath(Target)) return false;
  return !Arguments?.trim() || !hosts.includes(win32.basename(Target).toLowerCase().replace(/\.exe$/, ''));
}

/** Документы, ссылки и сценарии в список не попадают. */
export function parseStartApps(text: string): StartApp[] {
  const value: unknown = JSON.parse(text.replace(/^\uFEFF/, '').trim() || '[]');
  // PowerShell отдаёт единственный элемент без массива.
  return (Array.isArray(value) ? value : [value]).flatMap((row) => {
    const parsed = rowSchema.safeParse(row);
    return parsed.success && isAllowed(parsed.data) ? [{ name: parsed.data.Name, appId: parsed.data.AppID }] : [];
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
  const found: Partial<Record<BuiltinId, StartApp>> = {};
  for (const id of builtinIds) {
    const { names, appId } = known[id];
    const named = apps.filter(({ name }) => names.includes(name.trim().toLowerCase()));
    // Сайт, установленный через Chrome как приложение, уступает настоящей программе.
    const match =
      named.find((app) => appId.test(app.appId)) ??
      named.find((app) => !app.appId.includes('_crx_')) ??
      apps.find((app) => appId.test(app.appId)) ??
      named[0];
    if (match) found[id] = match;
  }
  return found;
}

/** Только чтение папки AppsFolder. Команда постоянная, чужих данных в ней нет. */
const script = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
(New-Object -ComObject Shell.Application).NameSpace('shell:AppsFolder').Items() | ForEach-Object {
  [pscustomobject]@{
    Name = $_.Name
    AppID = $_.Path
    Package = $_.ExtendedProperty('System.AppUserModel.PackageFamilyName')
    Target = $_.ExtendedProperty('System.Link.TargetParsingPath')
    Arguments = $_.ExtendedProperty('System.Link.Arguments')
  }
} | ConvertTo-Json -Compress`;

export async function listStartApps(): Promise<StartApp[]> {
  if (hidden) {
    const { ORBITA_START_APPS } = process.env;
    return ORBITA_START_APPS ? parseStartApps(await readFile(ORBITA_START_APPS, 'utf8')) : [];
  }
  const powershell = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const output = await new Promise<string>((resolve, reject) => {
    execFile(
      powershell,
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, timeout: 20_000, maxBuffer: 4_000_000, encoding: 'utf8' },
      (error, stdout) => (error ? reject(new Error('Не удалось прочитать меню «Пуск»')) : resolve(stdout)),
    );
  });
  try {
    return parseStartApps(output);
  } catch {
    // Ошибка JSON.parse цитирует текст, а в нём пути программ.
    throw new Error('Не удалось разобрать меню «Пуск»');
  }
}
