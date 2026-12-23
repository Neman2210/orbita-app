/** Цвет в OKLCH. `l` от 0 до 1, `h` в градусах. */
export interface Oklch {
  l: number;
  c: number;
  h: number;
  alpha?: number;
}

type Rgb = readonly [number, number, number];

const toLinear = (value: number) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
const toGamma = (value: number) => (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055);

function toLinearRgb({ l, c, h }: Oklch): Rgb {
  const angle = (h * Math.PI) / 180;
  const a = c * Math.cos(angle);
  const b = c * Math.sin(angle);
  const long = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const medium = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const short = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * long - 3.3077115913 * medium + 0.2309699292 * short,
    -1.2684380046 * long + 2.6097574011 * medium - 0.3413193965 * short,
    -0.0041960863 * long - 0.7034186147 * medium + 1.707614701 * short,
  ];
}

const inGamut = (color: Oklch) => toLinearRgb(color).every((value) => value >= -0.0005 && value <= 1.0005);

/** Уменьшает насыщенность до границы sRGB: яркость и тон остаются, поэтому контраст предсказуем. */
export function fitGamut(color: Oklch): Oklch {
  if (inGamut(color)) return color;
  let low = 0;
  let high = color.c;
  for (let step = 0; step < 18; step++) {
    const middle = (low + high) / 2;
    if (inGamut({ ...color, c: middle })) low = middle;
    else high = middle;
  }
  return { ...color, c: low };
}

/** sRGB от 0 до 1. */
export const toRgb = (color: Oklch): Rgb => {
  const [r, g, b] = toLinearRgb(fitGamut(color));
  const channel = (value: number) => toGamma(Math.min(1, Math.max(0, value)));
  return [channel(r), channel(g), channel(b)];
};

export function hexToOklch(hex: string): Oklch {
  const channel = (start: number) => toLinear(parseInt(hex.slice(start, start + 2), 16) / 255);
  const [r, g, b] = [channel(1), channel(3), channel(5)];
  const long = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const medium = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const short = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const a = 1.9779984951 * long - 2.428592205 * medium + 0.4505937099 * short;
  const bAxis = 0.0259040371 * long + 0.7827717662 * medium - 0.808675766 * short;
  const c = Math.hypot(a, bAxis);
  return {
    l: 0.2104542553 * long + 0.793617785 * medium - 0.0040720468 * short,
    c: c < 0.002 ? 0 : c,
    h: ((Math.atan2(bAxis, a) * 180) / Math.PI + 360) % 360,
  };
}

export const toHex = (color: Oklch): string =>
  `#${toRgb(color)
    .map((value) =>
      Math.round(value * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;

const round = (value: number, digits: number) => Number(value.toFixed(digits));

export function toCss(color: Oklch): string {
  const { l, c, h, alpha = 1 } = fitGamut(color);
  const channels = `${round(l, 4)} ${round(c, 4)} ${round(h, 2)}`;
  return alpha === 1 ? `oklch(${channels})` : `oklch(${channels} / ${round(alpha, 3)})`;
}

/** Накладывает полупрозрачный цвет на непрозрачный фон так же, как браузер. */
export function compositeRgb(top: Oklch, bottom: Rgb): Rgb {
  const alpha = top.alpha ?? 1;
  const [r, g, b] = toRgb(top);
  return [
    r * alpha + bottom[0] * (1 - alpha),
    g * alpha + bottom[1] * (1 - alpha),
    b * alpha + bottom[2] * (1 - alpha),
  ];
}

const luminance = ([r, g, b]: Rgb) => 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);

/** Контраст по WCAG 2, от 1 до 21. */
export function contrastRatio(a: Rgb, b: Rgb): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}
