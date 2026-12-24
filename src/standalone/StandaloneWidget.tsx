import { Unplug } from 'lucide-react';
import { lazy, Suspense, type ComponentType, type CSSProperties } from 'react';
import { Router } from 'react-router';
import { ErrorBoundary } from '@/app/ErrorBoundary';
import type { WidgetProps } from '@/app/feature';
import { isAllowedSize } from '@/app/widgets/layout';
import { useThemeSync } from '@/app/theme/useTheme';
import { Backdrop, Card, EmptyState, Toaster } from '@/design';
import { cx } from '@/lib/cx';
import { navigator } from './navigator';
import type { WidgetWindow } from './params';
import { useWidgetWindow } from './useWidgetWindow';
import { useLook } from './useLook';
import { WidgetClear, WidgetGlass } from './WidgetGlass';
import styles from './StandaloneWidget.module.css';

const WidgetEditor = lazy(async () => ({ default: (await import('./WidgetEditor')).WidgetEditor }));

/** Один виджет на всё окно, без меню и оболочки. */
export function StandaloneWidget({
  Widget,
  widget,
  size: initialSize,
  transparent,
  opacity: initialOpacity,
}: WidgetWindow & {
  /** `null`: в адресе незнакомый id. */
  Widget: ComponentType<WidgetProps> | null;
}) {
  useThemeSync();
  // Размер и прозрачность меняются на ходу, без перезагрузки страницы.
  const desktop = useWidgetWindow();
  const { size, look, background } = desktop?.state ?? {
    size: initialSize,
    look: { background: 'glass' as const, opacity: initialOpacity },
    background: null,
  };
  const { mode, backing } = useLook(look, background);
  const editing = desktop?.state.editing ?? false;
  const shown = widget && !isAllowedSize(widget, size) ? initialSize : size;

  return (
    <Router location="/" navigator={navigator}>
      {!transparent && <Backdrop />}
      {transparent && background && mode === 'glass' && <WidgetGlass {...background} />}
      {transparent && background && mode === 'clear' && <WidgetClear {...background} />}
      <main
        className={cx(styles.window, transparent && styles.transparent)}
        style={{ '--backing': `${backing}%` } as CSSProperties}
        data-widget={widget?.id}
        data-size={shown}
        data-look={mode}
        inert={editing}
      >
        {Widget ? (
          <ErrorBoundary subject="Виджет">
            <Suspense fallback={<Card />}>
              <Widget size={shown} />
            </Suspense>
          </ErrorBoundary>
        ) : (
          <Card>
            <EmptyState
              icon={Unplug}
              title="Такого виджета нет"
              text="Возможно, приложение обновилось. Убери это окно и добавь виджет заново."
            />
          </Card>
        )}
      </main>
      {editing && desktop && (
        <Suspense fallback={null}>
          <WidgetEditor api={desktop.api} title={widget?.title} sizes={widget?.sizes} size={shown} />
        </Suspense>
      )}
      <Toaster />
    </Router>
  );
}
