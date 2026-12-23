// @vitest-environment node
import { expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => 'C:/none', isPackaged: false } }));
const { parseColor, parseFit, readWallpaper } = await import('./wallpaper.ts');

it('понимает положение обоев из реестра', () => {
  expect(['0', '2', '6', '10', '22', '', '99'].map((style) => parseFit(style, '0'))).toEqual([
    'center', 'stretch', 'fit', 'fill', 'span', 'fill', 'fill',
  ]);
  expect(parseFit('0', '1')).toBe('tile');
});

it('цвет рабочего стола: только три числа, остальное чёрный', () => {
  expect(parseColor('58 110 165')).toBe('rgb(58 110 165)');
  for (const bad of ['', '1 2', '1 2 300', 'red', '1 2 3; url(x)']) expect(parseColor(bad)).toBe('rgb(0 0 0)');
});

it('в тестах настоящие обои не читаются', async () => {
  vi.stubEnv('ORBITA_WALLPAPER', 'C:/sample.png');
  expect(await readWallpaper()).toMatchObject({ file: 'C:/sample.png' });
  vi.stubEnv('ORBITA_WALLPAPER', '');
  expect(await readWallpaper()).toMatchObject({ file: null });
  vi.unstubAllEnvs();
});
