import { expect, it } from 'vitest';
import { compositeRgb, contrastRatio, hexToOklch, toRgb } from '@/design/theme/color';
import { presets, themeColors } from '@/design/theme/theme';
import { widgetOpacity } from '@/platform';
import { brightest, clearBacking } from './wallpaper';

const bases = [...Object.values(presets).map(({ base }) => base), ...['#ffffff', '#000000', '#00ff00', '#0000ff', '#ffff00', '#ff00ff'].map(hexToOklch)];
const grays = [0, 0.2, 0.4, 0.5, 0.6, 0.8, 1].map((value) => [value, value, value] as const);
const samples = [...grays, [1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 1, 0]] as const;

it('«Прозрачный»: текст читается на любых обоях, а на тёмных карточка почти прозрачная', () => {
  for (const base of bases) {
    const colors = themeColors(base);
    for (const [r, g, b] of samples) {
      const alpha = clearBacking(base, [r, g, b]) / 100;
      const backing = compositeRgb({ ...colors.bg, alpha }, [r, g, b]);
      for (const fill of ['card-top', 'card-bottom', 'tinted-bottom', 'vivid-top'] as const) {
        for (const text of ['text', 'text-2', 'text-3', 'accent'] as const) {
          const ratio = contrastRatio(toRgb(colors[text]), compositeRgb(colors[fill], backing));
          expect(ratio, `${text} на ${fill}, обои ${r} ${g} ${b}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
    expect(clearBacking(base, [0, 0, 0])).toBeLessThan(20);
    expect(clearBacking(base, [1, 1, 1])).toBeLessThanOrEqual(widgetOpacity.min);
  }
});

it('плотность берётся по самому светлому месту под окном, а не по всему экрану', () => {
  // Слева чёрное, справа белое.
  const pixels = new Uint8ClampedArray([0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255, 255, 40, 40, 40, 255]);
  const map = { columns: 4, rows: 1, pixels };
  const wallpaper = { fit: 'fill', color: 'black', width: 400, height: 100 } as const;
  const at = (x: number, width: number) => brightest(map, { x, y: 0, width, height: 100 }, wallpaper);
  expect(at(0, 150)).toEqual([0, 0, 0]);
  expect(at(120, 150)).toEqual([1, 1, 1]);
  // Окно за краем экрана: берётся то, что наверняка читается.
  expect(at(900, 50)).toEqual([1, 1, 1]);
});
