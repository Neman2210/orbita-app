import { useEffect, useSyncExternalStore } from 'react';
import { defineSetting, getSetting, newId, setSetting, useSetting, z } from '@/data';
import { buildTheme, defaultTheme, presetNames, type ThemeChoice } from '@/design/theme/theme';

const choiceSchema = z.object({
  preset: z.enum([...presetNames, 'custom']),
  custom: z.string().regex(/^#[\da-f]{6}$/i),
});

const themeSetting = defineSetting<ThemeChoice | null>({
  key: 'app.theme',
  schema: choiceSchema.nullable(),
  /** Ничего не выбирали: остаётся то, что в кеше. */
  fallback: null,
  scope: 'synced',
});

/**
 * Копия выбора: база читается асинхронно, а цвет нужен до первого кадра.
 * `unsaved` стоит, пока база не подтвердила запись. С ней кеш главнее базы: страницу могли закрыть
 * или обновить раньше, чем выбор сохранился, и старое значение из базы не должно его вытеснить.
 */
const cacheKey = 'orbita.theme';
const cacheSchema = choiceSchema.extend({ unsaved: z.string().optional() });
type Cached = z.output<typeof cacheSchema>;

function readCache(): Cached {
  try {
    const parsed = cacheSchema.safeParse(JSON.parse(localStorage.getItem(cacheKey) ?? 'null'));
    if (parsed.success) return parsed.data;
  } catch {
    // Испорченный кеш заменится при следующем выборе.
  }
  return defaultTheme;
}

const choiceOf = ({ preset, custom }: Cached): ThemeChoice => ({ preset, custom });

let shown: ThemeChoice = defaultTheme;
const listeners = new Set<() => void>();

function paint(choice: ThemeChoice): void {
  const theme = buildTheme(choice);
  for (const [name, value] of Object.entries(theme)) document.documentElement.style.setProperty(name, value);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme['--bg']);
  if (shown.preset === choice.preset && shown.custom === choice.custom) return;
  shown = choice;
  listeners.forEach((listener) => listener());
}

export const applyCachedTheme = () => paint(choiceOf(readCache()));

/** Записывает в базу выбор, который она ещё не подтвердила. При ошибке метка остаётся до следующего запуска. */
async function saveUnsaved(): Promise<void> {
  const { unsaved, ...choice } = readCache();
  if (!unsaved) return;
  await setSetting(themeSetting, choice);
  // Пока писали, могли выбрать следующий цвет: у него своя метка и своя запись.
  if (readCache().unsaved === unsaved) localStorage.setItem(cacheKey, JSON.stringify(choice));
}

function chooseTheme(choice: ThemeChoice): void {
  localStorage.setItem(cacheKey, JSON.stringify({ ...choice, unsaved: newId() }));
  paint(choice);
  saveUnsaved().catch((error: unknown) => console.error('Цвет не сохранился в базе', error));
}

/** Показывает сохранённый цвет, в том числе выбранный в другом окне или на другом устройстве. */
async function followSaved(): Promise<void> {
  // Читаем заново: значение, с которым нас разбудили, могло устареть.
  const saved = await getSetting(themeSetting);
  const cached = readCache();
  if (cached.unsaved || !saved) {
    paint(choiceOf(cached));
    return;
  }
  localStorage.setItem(cacheKey, JSON.stringify(saved));
  paint(saved);
}

export function useThemeSync(): void {
  const [saved] = useSetting(themeSetting);

  useEffect(() => {
    saveUnsaved().catch((error: unknown) => console.error('Цвет не сохранился в базе', error));
  }, []);

  useEffect(() => {
    if (saved !== undefined) void followSaved();
  }, [saved]);
}

export function useTheme(): [ThemeChoice, (choice: ThemeChoice) => void] {
  const choice = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => shown,
  );
  return [choice, chooseTheme];
}
