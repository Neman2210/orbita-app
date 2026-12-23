import type { LayoutDevice, WidgetDefinition, WidgetSize } from '../feature';

/** Место виджета на экране «Сегодня». Порядок в массиве = порядок на сетке. */
export type LayoutItem = {
  id: string;
  /** Строка, а не перечисление: раскладка могла прийти с устройства, где версия новее. */
  size: string;
  hidden: boolean;
};

export interface VisibleWidget {
  widget: WidgetDefinition;
  size: WidgetSize;
}

export const isAllowedSize = (widget: WidgetDefinition, size: string | null): size is WidgetSize =>
  (widget.sizes as readonly (string | null)[]).includes(size);

/**
 * Сводит сохранённую раскладку с виджетами этой версии приложения.
 * - Новый виджет встаёт после своего соседа из порядка по умолчанию.
 * - Незнакомый id остаётся в данных: его может знать версия на другом устройстве. На экране его нет.
 * - Размер, которого у виджета больше нет, заменяется размером по умолчанию.
 */
export function reconcile(
  saved: readonly LayoutItem[] | null,
  widgets: readonly WidgetDefinition[],
  device: LayoutDevice,
): LayoutItem[] {
  const byId = new Map(widgets.map((widget) => [widget.id, widget]));
  const seen = new Set<string>();
  const items: LayoutItem[] = [];
  for (const item of saved ?? []) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    const widget = byId.get(item.id);
    if (!widget) items.push(item);
    else {
      items.push({
        id: item.id,
        size: isAllowedSize(widget, item.size) ? item.size : widget.defaultSize[device],
        hidden: item.hidden && !widget.required,
      });
    }
  }
  widgets.forEach((widget, index) => {
    if (seen.has(widget.id)) return;
    const previous = widgets[index - 1];
    const at = previous ? items.findIndex((item) => item.id === previous.id) + 1 : 0;
    items.splice(at, 0, { id: widget.id, size: widget.defaultSize[device], hidden: false });
  });
  return items;
}

export function visibleWidgets(items: readonly LayoutItem[], widgets: readonly WidgetDefinition[]): VisibleWidget[] {
  const byId = new Map(widgets.map((widget) => [widget.id, widget]));
  return items.flatMap(({ id, size, hidden }) => {
    const widget = byId.get(id);
    return widget && !hidden && isAllowedSize(widget, size) ? [{ widget, size }] : [];
  });
}

/** Ставит `id` на место `targetId`, остальные сдвигаются. */
export function moveTo<T extends { id: string }>(items: readonly T[], id: string, targetId: string): T[] {
  const from = items.findIndex((item) => item.id === id);
  const to = items.findIndex((item) => item.id === targetId);
  const next = [...items];
  if (from < 0 || to < 0) return next;
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

/** Сдвигает `id` на `delta` мест среди видимых: скрытые и незнакомые виджеты шагом не считаются. */
export function moveBy(
  items: readonly LayoutItem[],
  widgets: readonly WidgetDefinition[],
  id: string,
  delta: number,
): LayoutItem[] {
  const visible = visibleWidgets(items, widgets).map(({ widget }) => widget.id);
  const target = visible[visible.indexOf(id) + delta];
  return target && visible.includes(id) ? moveTo(items, id, target) : [...items];
}

export const patchItem = (items: readonly LayoutItem[], id: string, patch: Partial<LayoutItem>): LayoutItem[] =>
  items.map((item) => (item.id === id ? { ...item, ...patch } : item));
