import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { swatchNames } from '@/data/schema';
import { compositeRgb, contrastRatio, toHex, toRgb, type Oklch } from '@/design/theme/color';
import { presetNames, presets, themeColors, type ThemeToken } from '@/design/theme/theme';

/**
 * Цвета виджетов iPhone это те же палитры, что в приложении. Swift не умеет OKLCH, поэтому готовые числа лежат
 * в Palette.swift. Сменились цвета приложения: `npx vitest run src/platform/ios/palette.test.ts -u`.
 */
const tokens: Partial<Record<ThemeToken, string>> = {
  bg: 'background',
  glow: 'glow',
  'glow-soft': 'glowSoft',
  'glow-edge': 'glowEdge',
  text: 'text',
  'text-2': 'text2',
  'text-3': 'text3',
  accent: 'accent',
  'accent-soft': 'accentSoft',
  'accent-line': 'accentLine',
  line: 'line',
  track: 'track',
};

const literal = (color: Oklch) => {
  const alpha = Math.round((color.alpha ?? 1) * 255).toString(16).padStart(2, '0');
  return `Color(rgba: 0x${`${toHex(color).slice(1)}${alpha}`.toUpperCase()})`;
};

const css = readFileSync('src/design/tokens.css', 'utf8');
const swatches = swatchNames.map((name) => {
  const [, l, c, h] = new RegExp(`--swatch-${name}: oklch\\(([\\d.]+) ([\\d.]+) ([\\d.]+)\\)`).exec(css) ?? [];
  return { name, color: { l: Number(l), c: Number(c), h: Number(h) } };
});

it('цвета виджетов совпадают с палитрами приложения', async () => {
  const used = Object.entries(tokens) as [ThemeToken, string][];
  const palettes = presetNames.map((name) => {
    const colors = themeColors(presets[name].base);
    const lines = used.map(([token, title]) => `        ${title}: ${literal(colors[token])}`);
    return `    /// ${presets[name].title}.\n    static let ${name} = Palette(\n${lines.join(',\n')}\n    )`;
  });
  const text = `import SwiftUI

// Собран из src/design тестом src/platform/ios/palette.test.ts, руками не правится.

/// Одна из палитр приложения.
struct Palette {
${used.map(([, title]) => `    let ${title}: Color`).join('\n')}

${palettes.join('\n\n')}

    /// Цвета пометок по именам из приложения.
    static let swatches: [String: Color] = [
${swatches.map(({ name, color }) => `        "${name}": ${literal(color)},`).join('\n')}
    ]
}
`;
  await expect(text).toMatchFileSnapshot('../../../ios/App/Widgets/Palette.swift');
});

it('текст на фоне виджета со свечением читается', () => {
  for (const name of presetNames) {
    const colors = themeColors(presets[name].base);
    const background = compositeRgb(colors.glow, toRgb(colors.bg));
    for (const token of ['text', 'text-2', 'text-3', 'accent'] as const) {
      expect(contrastRatio(toRgb(colors[token]), background), `${name} ${token}`).toBeGreaterThanOrEqual(4.5);
    }
  }
});

it('в «Изменить виджет» те же палитры с теми же именами', () => {
  const source = readFileSync('ios/App/Widgets/Options.swift', 'utf8');
  const titles = [...source.matchAll(/\.(\w+): "([А-ЯЁ][^"]+ая|[А-ЯЁ][^"]+ая|Графит)"/g)].map(([, name, title]) => [name, title]);
  expect(titles).toEqual(presetNames.map((name) => [name, presets[name].title]));
});
