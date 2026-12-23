import { hexToOklch, toCss, type Oklch } from './color';

export const presets = {
  green: { title: 'Зелёная', base: { l: 0.76, c: 0.19, h: 150 } },
  cyan: { title: 'Сине-голубая', base: { l: 0.72, c: 0.145, h: 232 } },
  red: { title: 'Красная', base: { l: 0.62, c: 0.225, h: 25 } },
  orange: { title: 'Оранжевая', base: { l: 0.72, c: 0.18, h: 52 } },
  violet: { title: 'Фиолетовая', base: { l: 0.65, c: 0.21, h: 294 } },
  pink: { title: 'Розовая', base: { l: 0.7, c: 0.2, h: 350 } },
  yellow: { title: 'Жёлтая', base: { l: 0.84, c: 0.17, h: 92 } },
  graphite: { title: 'Графит', base: { l: 0.78, c: 0.012, h: 260 } },
} as const satisfies Record<string, { title: string; base: Oklch }>;

export type PresetName = keyof typeof presets;
export const presetNames = Object.keys(presets) as PresetName[];

export type ThemeChoice = {
  preset: PresetName | 'custom';
  /** Свой цвет `#rrggbb`. Хранится и тогда, когда выбрана готовая палитра. */
  custom: string;
};

export const defaultTheme: ThemeChoice = { preset: 'green', custom: '#7c5cff' };

export const baseColor = (choice: ThemeChoice): Oklch =>
  choice.preset === 'custom' ? hexToOklch(choice.custom) : presets[choice.preset].base;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Вся тема из одного цвета. Тон берётся как есть, яркость ограничена так, чтобы текст читался. */
export function themeColors(base: Oklch) {
  const { h } = base;
  const c = Math.min(base.c, 0.24);
  const l = clamp(base.l, 0.58, 0.86);
  const color = (lightness: number, chroma: number, alpha = 1): Oklch => ({ l: lightness, c: chroma, h, alpha });

  return {
    bg: color(0.125, c * 0.09),
    /** Непрозрачные поверхности: окна при пониженной прозрачности, строка состояния. */
    solid: color(0.19, c * 0.14),

    glow: color(0.5, c * 0.85, 0.5),
    'glow-soft': color(0.42, c * 0.7, 0.34),
    /** Кромка планеты. Карточки с текстом проходят над ней, поэтому яркость ограничена. */
    'glow-edge': color(clamp(l, 0.62, 0.72), c * 0.9, 0.35),

    'card-top': color(0.31, c * 0.3, 0.58),
    'card-bottom': color(0.19, c * 0.18, 0.62),
    'tinted-bottom': color(0.36, c * 0.62, 0.74),
    'vivid-top': color(0.27, c * 0.4, 0.72),
    'vivid-bottom': color(0.44, c * 0.95, 0.96),
    line: color(0.92, c * 0.16, 0.13),
    'line-strong': color(0.94, c * 0.2, 0.26),
    shine: color(0.98, c * 0.08, 0.34),

    /** Стекло навигации и окон, поверх размытия. */
    glass: color(0.2, c * 0.2, 0.74),
    'glass-raised': color(0.24, c * 0.22, 0.86),

    field: color(0.1, c * 0.1, 0.42),
    hover: color(0.92, c * 0.2, 0.08),
    pressed: color(0.92, c * 0.2, 0.14),
    /** Незаполненная часть колец, полос и шкал. */
    track: color(0.9, c * 0.25, 0.14),

    text: color(0.975, c * 0.03),
    'text-2': color(0.86, c * 0.09),
    'text-3': color(0.79, c * 0.12),

    /** Акцент для текста и иконок на тёмном. */
    accent: color(Math.max(l, 0.79), c),
    /** Насыщенный акцент для заливок, колец и свечения. Мелкий текст им не писать. */
    vivid: color(l, base.c),
    'accent-soft': color(l, c, 0.18),
    'accent-line': color(l, c, 0.42),
    'accent-glow': color(l, c, 0.55),

    /** Светлая кнопка действия и активный пункт меню. */
    light: color(0.965, c * 0.13),
    'light-2': color(0.88, c * 0.42),
    'on-light': color(0.2, c * 0.3),
  } satisfies Record<string, Oklch>;
}

/**
 * Фон «Стекло» и «Прозрачный»: под страницей обои рабочего стола, хоть белые, хоть чёрные.
 * Проценты непрозрачности. Меньшие значения не проходят проверку контраста 4.5:1 в theme.test.ts.
 */
export const openSurfaces = {
  /** Слой цвета темы поверх обоев. Текста прямо на нём нет, поэтому нижняя граница невелика. */
  strength: { min: 15, max: 85, initial: 40 },
  /** Подложка карточек, заголовка страницы и названия. */
  backing: 68,
  glass: 88,
  raised: 94,
  /** Вуаль над карточками в режиме правки. Карточка под ней остаётся плотной. */
  editVeil: 30,
} as const;

export type ThemeToken = keyof ReturnType<typeof themeColors>;

export const buildTheme = (choice: ThemeChoice): Record<`--${ThemeToken}`, string> =>
  Object.fromEntries(
    Object.entries(themeColors(baseColor(choice))).map(([name, color]) => [`--${name}`, toCss(color)]),
  ) as Record<`--${ThemeToken}`, string>;
