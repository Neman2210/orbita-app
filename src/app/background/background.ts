import { useSyncExternalStore } from 'react';
import { z } from '@/data';
import { openSurfaces } from '@/design/theme/theme';
import { getPlatform, type BackgroundState } from '@/platform';

export const backgroundModes = ['solid', 'glass', 'clear'] as const;
export type BackgroundMode = (typeof backgroundModes)[number];

export const modeTitles: Record<BackgroundMode, string> = {
  solid: 'Обычный',
  glass: 'Стекло',
  clear: 'Прозрачный',
};

export interface BackgroundChoice {
  mode: BackgroundMode;
  /** Плотность затемнения в цвете темы, проценты. */
  strength: number;
}

interface Snapshot {
  choice: BackgroundChoice;
  /** `null`, пока обои не понадобились. */
  desktop: BackgroundState | null;
  /** Почему вместо выбранного фона обычный. */
  problem: string | null;
}

const { min, max, initial } = openSurfaces.strength;
const schema = z.object({ mode: z.enum(backgroundModes), strength: z.number().min(min).max(max) });

/** Только на этом ПК. Нужен до первого кадра, а база читается асинхронно, поэтому хранится здесь. */
const storageKey = 'orbita.background';

function readChoice(): BackgroundChoice {
  try {
    const parsed = schema.safeParse(JSON.parse(localStorage.getItem(storageKey) ?? 'null'));
    if (parsed.success) return parsed.data;
  } catch {
    // Испорченное значение заменится при следующем выборе.
  }
  return { mode: 'solid', strength: initial };
}

let snapshot: Snapshot = { choice: { mode: 'solid', strength: initial }, desktop: null, problem: null };
const listeners = new Set<() => void>();

const brokenImage = 'Не удалось открыть картинку обоев.';
const transparencyOff =
  'В Windows выключены эффекты прозрачности. Включи их: Параметры → Персонализация → Цвета.';

function publish(change: Partial<Snapshot>): void {
  snapshot = { ...snapshot, ...change };
  const { dataset, style } = document.documentElement;
  const mode = activeMode(snapshot);
  if (mode === 'solid') delete dataset.background;
  else dataset.background = mode;
  const { strength } = snapshot.choice;
  style.setProperty('--scrim', `${strength}%`);
  style.setProperty('--backing', `${Math.max(openSurfaces.backing, strength)}%`);
  style.setProperty('--glass-share', `${openSurfaces.glass}%`);
  style.setProperty('--raised-share', `${openSurfaces.raised}%`);
  listeners.forEach((listener) => listener());
}

const activeMode = ({ choice, desktop, problem }: Snapshot): BackgroundMode =>
  desktop && !problem ? choice.mode : 'solid';

const problemOf = (state: BackgroundState) => (state.available ? null : transparencyOff);

async function connect(): Promise<void> {
  const { desktop } = getPlatform();
  if (!desktop || snapshot.desktop) return;
  try {
    const state = await desktop.getBackground();
    desktop.onBackground((next) => {
      // Новая картинка могла починить прежнюю ошибку, сдвиг окна нет.
      const sameImage = next.image === snapshot.desktop?.image;
      const stillBroken = sameImage && snapshot.problem === brokenImage ? brokenImage : null;
      publish({ desktop: next, problem: problemOf(next) ?? stillBroken });
    });
    publish({ desktop: state, problem: problemOf(state) });
  } catch {
    publish({ problem: 'Не удалось прочитать обои рабочего стола.' });
  }
}

/** До первого рендера: сохранённый фон появляется сразу, без вспышки обычного. */
export async function initBackground(): Promise<void> {
  if (!getPlatform().desktop) return;
  publish({ choice: readChoice() });
  if (snapshot.choice.mode !== 'solid') await connect();
}

export async function setBackground(choice: BackgroundChoice): Promise<void> {
  localStorage.setItem(storageKey, JSON.stringify(choice));
  publish({ choice });
  if (choice.mode !== 'solid') await connect();
}

/** Картинку не удалось открыть: формат незнаком или файл исчез. */
export const reportBrokenImage = () => publish({ problem: brokenImage });

/** Следующий режим по кругу. Возвращает объяснение, если он сейчас невозможен. */
export async function cycleBackground(): Promise<string | null> {
  const { choice } = snapshot;
  const next = backgroundModes[(backgroundModes.indexOf(choice.mode) + 1) % backgroundModes.length] ?? 'solid';
  await setBackground({ ...choice, mode: next });
  return next === 'solid' ? null : snapshot.problem;
}

export function useBackground() {
  const current = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => snapshot,
  );
  return { ...current, active: activeMode(current), supported: getPlatform().desktop !== null };
}
