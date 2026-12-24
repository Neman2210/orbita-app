import { assistantSettings } from '@/features/assistant';
import { campusFeature } from '@/features/campus';
import { contestsFeature } from '@/features/contests';
import { goalsFeature } from '@/features/goals';
import { launcherFeature } from '@/features/launcher';
import { notesFeature } from '@/features/notes';
import { projectsFeature } from '@/features/projects';
import { settingsFeature } from '@/features/settings';
import { todayFeature } from '@/features/today';
import { weekFeature } from '@/features/week';
import { retryQuarantine } from '@/data';
import { syncModule } from '@/sync';
import type { FeatureId, FeatureModule, SettingsSectionDefinition, WidgetDefinition } from './feature';

/** Порядок в меню ПК. Настройки стоят отдельно, справа. */
export const features: readonly FeatureModule[] = [
  todayFeature,
  weekFeature,
  goalsFeature,
  notesFeature,
  campusFeature,
  contestsFeature,
  projectsFeature,
  launcherFeature,
  settingsFeature,
];

/** Нижнее меню телефона. Остальные разделы лежат в «Ещё». */
const mobileBar: readonly FeatureId[] = ['today', 'week', 'notes', 'campus'];
export const mobileMain = features.filter((feature) => mobileBar.includes(feature.id));
export const mobileMore = features.filter((feature) => !mobileBar.includes(feature.id));

const byOrder = (a: { order: number }, b: { order: number }) => a.order - b.order;

export const widgets: readonly WidgetDefinition[] = features
  .flatMap((feature) => feature.widgets ?? [])
  .sort(byOrder);
/** Виджеты экрана «Сегодня». */
export const gridWidgets = widgets.filter(({ windowOnly }) => !windowOnly);

export const settingsSections: readonly SettingsSectionDefinition[] = [
  ...features.flatMap((feature) => feature.settingsSections ?? []),
  ...assistantSettings,
  ...syncModule.settingsSections,
].sort(byOrder);

let started = false;

/** Фоновая работа разделов, один раз за запуск. Ошибка одного не мешает остальным. */
export function runStartHooks(): void {
  if (started) return;
  started = true;
  for (const start of [retryQuarantine, ...features.map((feature) => feature.onAppStart), syncModule.onAppStart]) {
    if (!start) continue;
    void Promise.resolve()
      .then(() => start({ whenFresh: syncModule.whenFresh }))
      .catch((error: unknown) => console.error('Ошибка запуска раздела', error));
  }
}

/** Подгружает страницы, пока владелец смотрит на первую: переходы становятся мгновенными. */
export function warmPages(): void {
  for (const { page } of features) void page().catch(() => undefined);
}
