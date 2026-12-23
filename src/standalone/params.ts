import type { WidgetDefinition, WidgetSize } from '@/app/feature';
import { isAllowedSize } from '@/app/widgets/layout';

export const widgetPath = '/widget/';

/** Подложка под карточкой в прозрачном окне. Ниже 65% текст поверх светлых обоев не читается. */
export const opacityRange = { min: 65, max: 100, initial: 82 } as const;

export interface WidgetWindow {
  widget: WidgetDefinition | null;
  size: WidgetSize;
  transparent: boolean;
  /** Проценты. */
  opacity: number;
}

/** Разбирает `/widget/<id>?size=M&transparent=1&opacity=82`. Ошибки в адресе заменяются на значения по умолчанию. */
export function parseWidgetUrl(url: URL, widgets: readonly WidgetDefinition[]): WidgetWindow {
  const id = url.pathname.slice(widgetPath.length).replace(/\/$/, '');
  const widget = widgets.find((item) => item.id === id) ?? null;
  const size = url.searchParams.get('size');
  const opacity = Number(url.searchParams.get('opacity') ?? opacityRange.initial);
  return {
    widget,
    size: widget && isAllowedSize(widget, size) ? size : (widget?.defaultSize.desktop ?? 'M'),
    transparent: url.searchParams.get('transparent') === '1',
    opacity: Number.isFinite(opacity)
      ? Math.min(opacityRange.max, Math.max(opacityRange.min, Math.round(opacity)))
      : opacityRange.initial,
  };
}
