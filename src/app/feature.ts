import type { LucideIcon } from 'lucide-react';
import type { ComponentType } from 'react';

export type FeatureId =
  | 'today'
  | 'week'
  | 'goals'
  | 'notes'
  | 'campus'
  | 'contests'
  | 'projects'
  | 'launcher'
  | 'settings';

/** Страницы и виджеты грузятся лениво: `() => import('./NotesPage')` с default-экспортом. */
export type Lazy<P = object> = () => Promise<{ default: ComponentType<P> }>;

export const widgetSizes = ['S', 'M', 'L', 'XL'] as const;
/** Маленький, средний, большой, огромный. Место на сетке: src/app/widgets/sizes.ts. */
export type WidgetSize = (typeof widgetSizes)[number];

export interface WidgetProps {
  /**
   * Сколько показывать: S одно главное, M короткий список, L подробнее, XL всё.
   * Точные ширина и высота бывают любыми (сетка растягивает соседей, окно тянут мышью),
   * поэтому внутри размера раскладка гибкая: container queries, а не пиксели.
   */
  size: WidgetSize;
}

/** Раскладка ПК и телефона хранится отдельно. */
export type LayoutDevice = 'desktop' | 'phone';

export interface WidgetDefinition {
  /**
   * С префиксом раздела: `notes-recent`. Латиница, цифры и дефис: это часть адреса `/widget/<id>`.
   * Хранится в раскладке владельца, поэтому не меняется.
   */
  id: string;
  title: string;
  /** Что видно в виджете: подпись в списке «Виджеты». */
  description: string;
  /** Размеры, в которых виджет выглядит хорошо. */
  sizes: readonly WidgetSize[];
  defaultSize: Record<LayoutDevice, WidgetSize>;
  /** Меньше значит выше. Шаг 10, чтобы новый виджет встал между соседями. */
  order: number;
  load: Lazy<WidgetProps>;
  /** Нельзя скрыть с экрана «Сегодня». */
  required?: boolean;
  /** Только отдельное окно на рабочем столе Windows. На «Сегодня» то же самое уже показывает другой виджет. */
  windowOnly?: boolean;
}

export interface SettingsSectionDefinition {
  id: string;
  title: string;
  icon: LucideIcon;
  order: number;
  load: Lazy;
}

/** `fresh`: на устройстве всё, что было на сервере после вопроса. `none`: синхронизации нет или вход кончился. */
export type Freshness = 'fresh' | 'none' | 'stopped';

/** Что оболочка даёт разделам при запуске. */
export interface AppServices {
  /**
   * Дождаться правок с других устройств. Нет сети или сервер не отвечает: ждёт, пока синхронизация не пройдёт, хоть
   * часами. `signal` прекращает ожидание, ответ тогда `stopped`.
   */
  whenFresh: (signal: AbortSignal) => Promise<Freshness>;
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
  onAppStart?: (app: AppServices) => void | Promise<void>;
}
