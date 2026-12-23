import { Suspense, useMemo, type CSSProperties } from 'react';
import { ErrorBoundary } from '@/app/ErrorBoundary';
import { lazyComponent } from '@/app/lazy';
import { Card } from '@/design';
import { useIsPhone, useMediaQuery } from '@/lib/useMediaQuery';
import { packBento } from './packBento';
import { useWidgetVisibility } from './visibility';
import styles from './WidgetGrid.module.css';

/** Сетка виджетов из реестра. На телефоне одна колонка в том же порядке. */
export function WidgetGrid() {
  const { visible } = useWidgetVisibility();
  const isPhone = useIsPhone();
  const isNarrow = useMediaQuery('(max-width: 1099px)');
  const columns = isNarrow ? 6 : 12;

  const cells = useMemo(() => {
    const items = (visible ?? []).map(({ id, size }) => ({
      id,
      rows: size.rows,
      cols: isNarrow ? (size.cols > 4 ? 6 : 3) : size.cols,
    }));
    return new Map(packBento(items, columns).map((cell) => [cell.id, cell]));
  }, [visible, columns, isNarrow]);

  if (!visible) return null;
  return (
    <div className={styles.grid} style={{ '--columns': columns } as CSSProperties}>
      {visible.map(({ id, load }) => {
        const cell = cells.get(id);
        const Widget = lazyComponent(load);
        const area =
          cell && !isPhone
            ? `${cell.row + 1} / ${cell.col + 1} / span ${cell.rows} / span ${cell.cols}`
            : undefined;
        return (
          <div key={id} className={styles.slot} style={{ gridArea: area }} data-widget={id}>
            <ErrorBoundary subject="Виджет">
              <Suspense fallback={<Card />}>
                <Widget />
              </Suspense>
            </ErrorBoundary>
          </div>
        );
      })}
    </div>
  );
}
