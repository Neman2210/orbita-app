import type { LucideIcon } from 'lucide-react';
import type { ComponentType } from 'react';

export type FeatureId = 'today' | 'week' | 'goals' | 'notes' | 'campus' | 'projects' | 'launcher' | 'settings';

/** Страницы и виджеты грузятся лениво: `() => import('./NotesPage')` с default-экспортом. */
export type Lazy = () => Promise<{ default: ComponentType }>;

export interface WidgetDefinition {
  /** С префиксом раздела: `notes.recent`. Попадает в настройки, поэтому не меняется. */
  id: string;
  title: string;
  /** Что видно в виджете: подпись в списке «Виджеты». */
  description: string;
  /** Место на сетке ПК: 12 колонок, строка около 100px. На телефоне высота по содержимому. */
  size: { cols: number; rows: number };
  /** Меньше значит выше. Шаг 10, чтобы новый виджет встал между соседями. */
  order: number;
  load: Lazy;
  /** Нельзя скрыть. */
  required?: boolean;
}

export interface SettingsSectionDefinition {
  id: string;
  title: string;
  icon: LucideIcon;
  order: number;
  load: Lazy;
}

export interface FeatureModule {
  id: FeatureId;
  title: string;
  /** Адрес без вложенных путей: `/notes`. Раздел сам разбирает `/notes/...` через <Routes>. */
  path: `/${FeatureId}`;
  icon: LucideIcon;
  page: Lazy;
  widgets?: readonly WidgetDefinition[];
  settingsSections?: readonly SettingsSectionDefinition[];
  /** Один раз после первого показа интерфейса: обновить кеш, создать записи по умолчанию. */
  onAppStart?: () => void | Promise<void>;
}
