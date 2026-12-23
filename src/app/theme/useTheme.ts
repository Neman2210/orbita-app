import { useEffect } from 'react';
import { defineSetting, useSetting, z } from '@/data';
import { buildTheme, defaultTheme, presetNames, type ThemeChoice } from '@/design/theme/theme';

const schema = z.object({
  preset: z.enum([...presetNames, 'custom']),
  custom: z.string().regex(/^#[\da-f]{6}$/i),
});

/** Копия выбора: база читается асинхронно, а цвет нужен до первого кадра. */
const cacheKey = 'orbita.theme';

function readCache(): ThemeChoice {
  try {
    const parsed = schema.safeParse(JSON.parse(localStorage.getItem(cacheKey) ?? 'null'));
    return parsed.success ? parsed.data : defaultTheme;
  } catch {
    return defaultTheme;
  }
}

const themeSetting = defineSetting({
  key: 'app.theme',
  schema: z.custom<Record<string, string> & ThemeChoice>((value) => schema.safeParse(value).success),
  // Пока ничего не сохранено, действует кеш: иначе цвет мигнул бы на зелёный.
  fallback: { ...readCache() },
  scope: 'synced',
});

export function applyTheme(choice: ThemeChoice): void {
  const theme = buildTheme(choice);
  for (const [name, value] of Object.entries(theme)) document.documentElement.style.setProperty(name, value);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme['--bg']);
  localStorage.setItem(cacheKey, JSON.stringify(choice));
}

export const applyCachedTheme = () => applyTheme(readCache());

/** Следит за сохранённой темой, в том числе пришедшей с другого устройства. */
export function useThemeSync(): void {
  const [choice] = useSetting(themeSetting);
  useEffect(() => {
    if (choice) applyTheme(choice);
  }, [choice]);
}

export function useTheme(): [ThemeChoice, (choice: ThemeChoice) => void] {
  const [saved, save] = useSetting(themeSetting);
  return [
    saved ?? readCache(),
    (choice) => {
      applyTheme(choice);
      void save({ ...choice });
    },
  ];
}
