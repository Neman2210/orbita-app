import { Unplug } from 'lucide-react';
import { lazy, Suspense, type ComponentType, type CSSProperties } from 'react';
import { createPath, Router, type Navigator } from 'react-router';
import { ErrorBoundary } from '@/app/ErrorBoundary';
import type { WidgetProps } from '@/app/feature';
import { isAllowedSize } from '@/app/widgets/layout';
import { useThemeSync } from '@/app/theme/useTheme';
import { Backdrop, Card, EmptyState, Toaster } from '@/design';
import { cx } from '@/lib/cx';
import { getPlatform } from '@/platform';
import type { WidgetWindow } from './params';
import { useWidgetWindow } from './useWidgetWindow';
import { WidgetGlass } from './WidgetGlass';
import styles from './StandaloneWidget.module.css';

const WidgetEditor = lazy(async () => ({ default: (await import('./WidgetEditor')).WidgetEditor }));

/** Ссылка внутри виджета открывает раздел в главном окне, а сам виджет остаётся на месте. */
const openInApp: Navigator['push'] = (to) => {
  void getPlatform().openSection(typeof to === 'string' ? to : createPath(to));
};
const navigator: Navigator = {
  createHref: (to) => (typeof to === 'string' ? to : createPath(to)),
  push: openInApp,
  replace: openInApp,
  go: () => undefined,
};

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
  const { size, opacity } = desktop?.state ?? { size: initialSize, opacity: initialOpacity };
  const editing = desktop?.state.editing ?? false;
  const shown = widget && !isAllowedSize(widget, size) ? initialSize : size;

  return (
    <Router location="/" navigator={navigator}>
      {!transparent && <Backdrop />}
      {transparent && desktop?.state.background && <WidgetGlass {...desktop.state.background} />}
      <main
        className={cx(styles.window, transparent && styles.transparent)}
        style={{ '--backing': `${opacity}%` } as CSSProperties}
        data-widget={widget?.id}
        data-size={shown}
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
          <WidgetEditor api={desktop.api} widget={widget} size={shown} />
        </Suspense>
      )}
      <Toaster />
    </Router>
  );
}
