import { describe, expect, it } from 'vitest';
import { compositeRgb, contrastRatio, hexToOklch, toHex, toRgb, type Oklch } from './color';
import {
  baseColor,
  buildTheme,
  defaultTheme,
  openSurfaces,
  presetNames,
  themeColors,
  type ThemeChoice,
  type ThemeToken,
} from './theme';

/** Самые светлые фоны, на которых встречается текст: свечение под карточкой и стекло над белым. */
function backgrounds(base: Oklch) {
  const colors = themeColors(base);
  const bg = toRgb(colors.bg);
  // Как в Backdrop.module.css: два пятна и ореол планеты могут сойтись в одной точке.
  const glow = [colors['glow-soft'], colors.glow, colors['glow-soft']].reduce(
    (below, layer) => compositeRgb(layer, below),
    bg,
  );
  const card = (token: ThemeToken) => compositeRgb(colors[token], glow);
  const rim = compositeRgb(colors['card-top'], compositeRgb(colors['glow-edge'], glow));
  return {
    'фон': bg,
    'свечение': glow,
    'карточка': card('card-top'),
    'карточка, низ': card('card-bottom'),
    'тонированная': card('tinted-bottom'),
    'яркая, верх': card('vivid-top'),
    'яркая, низ': card('vivid-bottom'),
    'карточка над кромкой планеты': rim,
    'строка под курсором': compositeRgb(colors.hover, card('card-top')),
    'поле': compositeRgb(colors.field, card('card-top')),
    'окно': compositeRgb(colors['glass-raised'], glow),
    'меню': compositeRgb(colors.glass, glow),
  };
}

function weakest(base: Oklch) {
  const colors = themeColors(base);
  const problems: string[] = [];
  for (const [name, background] of Object.entries(backgrounds(base))) {
    const tokens: ThemeToken[] = name === 'яркая, низ' ? ['text', 'text-2'] : ['text', 'text-2', 'text-3', 'accent'];
    for (const token of tokens) {
      const ratio = contrastRatio(toRgb(colors[token]), background);
      if (ratio < 4.5) problems.push(`${token} на «${name}»: ${ratio.toFixed(2)}`);
    }
  }
  for (const surface of ['light', 'light-2'] as const) {
    const ratio = contrastRatio(toRgb(colors['on-light']), toRgb(colors[surface]));
    if (ratio < 4.5) problems.push(`on-light на ${surface}: ${ratio.toFixed(2)}`);
  }
  // Кольца, полосы и рамка фокуса: не текст, хватает 3:1.
  const graphic = contrastRatio(toRgb(colors.vivid), toRgb(colors.bg));
  if (graphic < 3) problems.push(`vivid на фоне: ${graphic.toFixed(2)}`);
  return problems;
}

describe('контраст темы', () => {
  it.each(presetNames)('палитра %s', (preset) => {
    expect(weakest(baseColor({ ...defaultTheme, preset }))).toEqual([]);
  });

  it('любой свой цвет, включая чёрный, белый и чистые тона', () => {
    const levels = ['00', '55', 'aa', 'ff'];
    const problems = levels.flatMap((r) =>
      levels.flatMap((g) =>
        levels.flatMap((b) => {
          const hex = `#${r}${g}${b}`;
          return weakest(hexToOklch(hex)).map((problem) => `${hex} ${problem}`);
        }),
      ),
    );
    expect(problems).toEqual([]);
  });
});

describe('фон с обоями рабочего стола', () => {
  const samples: Oklch[] = [
    ...presetNames.map((preset) => baseColor({ ...defaultTheme, preset })),
    ...['#000000', '#ffffff', '#ff0000', '#00ff00', '#0000ff', '#ffff00', '#00ffff', '#ff00ff'].map(hexToOklch),
  ];
  const wallpapers = { белые: [1, 1, 1], чёрные: [0, 0, 0] } as const;

  it.each(Object.entries(wallpapers))('%s обои, самое слабое затемнение: текст не ниже 4.5:1', (_name, wallpaper) => {
    const problems = samples.flatMap((base) => {
      const colors = themeColors(base);
      const veil = (token: 'bg' | 'solid', percent: number) => ({ ...colors[token], alpha: percent / 100 });
      const scrim = compositeRgb(
        colors['glow-soft'],
        compositeRgb(veil('bg', openSurfaces.strength.min), wallpaper),
      );
      const backing = compositeRgb(veil('bg', openSurfaces.backing), scrim);
      const surfaces = {
        заголовок: backing,
        карточка: compositeRgb(colors['card-top'], backing),
        'карточка, низ': compositeRgb(colors['card-bottom'], backing),
        тонированная: compositeRgb(colors['tinted-bottom'], backing),
        яркая: compositeRgb(colors['vivid-top'], backing),
        'строка под курсором': compositeRgb(colors.hover, compositeRgb(colors['card-top'], backing)),
        меню: compositeRgb(veil('solid', openSurfaces.glass), scrim),
        окно: compositeRgb(veil('solid', openSurfaces.raised), scrim),
      };
      return Object.entries(surfaces).flatMap(([surface, background]) =>
        (['text', 'text-2', 'text-3', 'accent'] as const).flatMap((token) => {
          const ratio = contrastRatio(toRgb(colors[token]), background);
          return ratio < 4.5 ? [`${toHex(base)} ${token} на «${surface}»: ${ratio.toFixed(2)}`] : [];
        }),
      );
    });
    expect(problems).toEqual([]);
  });
});

it('режим правки: приглушённый текст читается на белых и чёрных обоях', () => {
  const samples = [...presetNames.map((preset) => baseColor({ ...defaultTheme, preset })), hexToOklch('#ffffff')];
  for (const base of samples) {
    const colors = themeColors(base);
    const bg = (percent: number) => ({ ...colors.bg, alpha: percent / 100 });
    const veil = (rgb: Parameters<typeof compositeRgb>[1]) => compositeRgb(bg(openSurfaces.editVeil), rgb);
    for (const wallpaper of [[1, 1, 1], [0, 0, 0]] as const) {
      const scrim = compositeRgb(colors['glow-soft'], compositeRgb(bg(openSurfaces.strength.min), wallpaper));
      const card = compositeRgb(colors['card-top'], compositeRgb(bg(openSurfaces.backing), scrim));
      for (const token of ['text', 'text-2'] as const) {
        const ratio = contrastRatio(veil(toRgb(colors[token])), veil(card));
        expect(ratio, `${toHex(base)} ${token}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  }
});

it('hex переводится в OKLCH и обратно без потерь', () => {
  for (const hex of ['#000000', '#ffffff', '#ff0000', '#00ff00', '#0000ff', '#7c5cff', '#808080']) {
    expect(toHex(hexToOklch(hex))).toBe(hex);
  }
});

it('палитры дают разные акценты, а тема содержит только токены OKLCH', () => {
  const choices: ThemeChoice[] = presetNames.map((preset) => ({ ...defaultTheme, preset }));
  expect(new Set(choices.map((choice) => buildTheme(choice)['--vivid'])).size).toBe(presetNames.length);
  for (const value of Object.values(buildTheme(defaultTheme))) expect(value).toMatch(/^oklch\([\d. /]+\)$/);
});
