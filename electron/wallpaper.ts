import { execFile } from 'node:child_process';
import { existsSync, statSync, watch, type FSWatcher } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { app } from 'electron';
import type { WallpaperFit } from '../src/platform/types.ts';

export interface Wallpaper {
  /** `null`: на рабочем столе сплошной цвет. */
  file: string | null;
  fit: WallpaperFit;
  color: string;
  /** На мониторах разные картинки, а `file` только одна из них. */
  mixed: boolean;
}

const run = promisify(execFile);
const themes = join(app.getPath('appData'), 'Microsoft', 'Windows', 'Themes');

/** Значение реестра. Команда и ключи постоянные, снаружи в неё ничего не попадает. */
async function readRegistry(key: string, name: string): Promise<string> {
  try {
    const { stdout } = await run('reg.exe', ['query', key, '/v', name], { windowsHide: true, timeout: 3_000 });
    return /REG_(?:SZ|EXPAND_SZ)\s+(.*)/.exec(stdout)?.[1]?.trim() ?? '';
  } catch {
    return '';
  }
}

/** Числа из `Control Panel\Desktop`: так Windows хранит «Положение» обоев. */
export function parseFit(style: string, tile: string): WallpaperFit {
  if (tile === '1') return 'tile';
  const styles: Partial<Record<string, WallpaperFit>> = { '0': 'center', '2': 'stretch', '6': 'fit', '10': 'fill', '22': 'span' };
  return styles[style] ?? 'fill';
}

/** `"58 110 165"` в цвет CSS. */
export function parseColor(value: string): string {
  const channels = value.split(/\s+/).map(Number);
  const valid = channels.length === 3 && channels.every((channel) => Number.isInteger(channel) && channel >= 0 && channel <= 255);
  return valid ? `rgb(${channels.join(' ')})` : 'rgb(0 0 0)';
}

export async function readWallpaper(): Promise<Wallpaper> {
  // Тесты и снимки экрана берут придуманную картинку: настоящие обои владельца в них не попадают.
  const sample = app.isPackaged ? undefined : process.env.ORBITA_WALLPAPER;
  if (sample !== undefined) return { file: sample || null, fit: 'fill', color: 'rgb(40 60 90)', mixed: false };

  const desktop = 'HKCU\\Control Panel\\Desktop';
  const [source, style, tile, color] = await Promise.all([
    readRegistry(desktop, 'WallPaper'),
    readRegistry(desktop, 'WallpaperStyle'),
    readRegistry(desktop, 'TileWallpaper'),
    readRegistry('HKCU\\Control Panel\\Colors', 'Background'),
  ]);
  // Готовая копия Windows есть и у слайд-шоу. Пустой `WallPaper` означает сплошной цвет, даже если копия осталась.
  const ready = join(themes, 'TranscodedWallpaper');
  const file = source === '' ? null : [ready, source].find((path) => existsSync(path));
  // Вторая готовая копия появляется, когда у мониторов свои картинки.
  const mixed = existsSync(join(themes, 'Transcoded_001'));
  return { file: file ?? null, fit: parseFit(style, tile), color: parseColor(color), mixed };
}

/** Метка версии: меняется вместе с картинкой, чтобы страница загрузила новую. */
export function versionOf(file: string): string {
  try {
    const { mtimeMs, size } = statSync(file);
    return `${Math.round(mtimeMs)}-${size}`;
  } catch {
    return '0';
  }
}

/** Следит за сменой обоев и слайд-шоу. */
export function watchWallpaper(onChange: () => void): FSWatcher | null {
  if (!existsSync(themes)) return null;
  let timer: NodeJS.Timeout | undefined;
  // Windows пишет файл в несколько приёмов.
  return watch(themes, () => {
    clearTimeout(timer);
    timer = setTimeout(onChange, 600);
  });
}
