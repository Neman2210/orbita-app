import { expect, it } from 'vitest';
import { widgets } from '@/app/registry';
import { compositeRgb, contrastRatio, hexToOklch, toRgb, type Oklch } from '@/design/theme/color';
import { presets, themeColors } from '@/design/theme/theme';
import { opacityRange, parseWidgetUrl } from './params';

const parse = (path: string) => {
  const { widget, ...rest } = parseWidgetUrl(new URL(path, 'http://localhost'), widgets);
  return { id: widget?.id ?? null, ...rest };
};

it('читает виджет, размер и прозрачность', () => {
  expect(parse('/widget/campus-next?size=XL&transparent=1&opacity=90')).toEqual({
    id: 'campus-next',
    size: 'XL',
    transparent: true,
    opacity: 90,
  });
});

it('ошибки в адресе не ломают окно', () => {
  expect(parse('/widget/today-top3')).toMatchObject({ size: 'M', transparent: false, opacity: opacityRange.initial });
  expect(parse('/widget/today-top3?size=XL&opacity=5')).toMatchObject({ size: 'M', opacity: opacityRange.min });
  expect(parse('/widget/today-top3/?size=S&opacity=много')).toMatchObject({ id: 'today-top3', size: 'S', opacity: 82 });
  expect(parse('/widget/нет')).toMatchObject({ id: null, size: 'M' });
});

it('текст читается на белых и чёрных обоях при наименьшей разрешённой подложке', () => {
  const bases: Oklch[] = [
    ...Object.values(presets).map(({ base }) => base),
    ...['#ffffff', '#000000', '#00ff00', '#0000ff', '#ffff00', '#ff00ff'].map(hexToOklch),
  ];
  for (const base of bases) {
    const colors = themeColors(base);
    for (const wallpaper of [
      [1, 1, 1],
      [0, 0, 0],
    ] as const) {
      const backing = compositeRgb({ ...colors.bg, alpha: opacityRange.min / 100 }, wallpaper);
      for (const fill of ['card-top', 'card-bottom', 'tinted-bottom', 'vivid-top'] as const) {
        for (const text of ['text', 'text-2', 'text-3', 'accent'] as const) {
          const ratio = contrastRatio(toRgb(colors[text]), compositeRgb(colors[fill], backing));
          expect(ratio, `${text} на ${fill}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  }
});
