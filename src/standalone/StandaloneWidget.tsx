import { Unplug } from 'lucide-react';
import { Suspense, type ComponentType, type CSSProperties } from 'react';
import { createPath, Router, type Navigator } from 'react-router';
import { ErrorBoundary } from '@/app/ErrorBoundary';
import type { WidgetProps } from '@/app/feature';
import { useThemeSync } from '@/app/theme/useTheme';
import { Backdrop, Card, EmptyState, Toaster } from '@/design';
import { cx } from '@/lib/cx';
import { getPlatform } from '@/platform';
import type { WidgetWindow } from './params';
import styles from './StandaloneWidget.module.css';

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
  size,
  transparent,
  opacity,
}: WidgetWindow & {
  /** `null`: в адресе незнакомый id. */
  Widget: ComponentType<WidgetProps> | null;
}) {
  useThemeSync();

  return (
    <Router location="/" navigator={navigator}>
      {!transparent && <Backdrop />}
      <main
        className={cx(styles.window, transparent && styles.transparent)}
        style={{ '--backing': `${opacity}%` } as CSSProperties}
        data-widget={widget?.id}
        data-size={size}
      >
        {Widget ? (
          <ErrorBoundary subject="Виджет">
            <Suspense fallback={<Card />}>
              <Widget size={size} />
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
      <Toaster />
    </Router>
  );
}
