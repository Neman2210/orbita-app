import { Suspense, useMemo, type CSSProperties } from 'react';
import { ErrorBoundary } from '@/app/ErrorBoundary';
import { lazyComponent } from '@/app/lazy';
import { Card } from '@/design';
import { cx } from '@/lib/cx';
import { useMediaQuery } from '@/lib/useMediaQuery';
import { packBento } from './packBento';
import { grids } from './sizes';
import { useWidgetLayout } from './useWidgetLayout';
import styles from './WidgetGrid.module.css';

/** Сетка «Сегодня» без правки, для рабочего стола Windows. Раскладка всегда от ПК, даже в узкой колонке. */
export function StaticGrid() {
  const { layout } = useWidgetLayout('desktop');
  const isHuge = useMediaQuery('(min-width: 2200px)');
  const isNarrow = useMediaQuery('(max-width: 1099px)');
  const isColumn = useMediaQuery('(max-width: 767px)');
  const { columns, cells } = grids[isColumn ? 'phone' : isNarrow ? 'narrow' : isHuge ? 'huge' : 'wide'];
  const visible = layout?.visible;
  const tiles = useMemo(() => {
    const items = (visible ?? []).map(({ widget, size }) => ({ id: widget.id, ...cells[size] }));
    const places = new Map(packBento(items, columns).map((cell) => [cell.id, cell]));
    return (visible ?? []).map((tile) => ({ ...tile, cell: places.get(tile.widget.id) }));
  }, [visible, cells, columns]);

  return (
    <div className={cx(styles.grid, isColumn ? styles.phone : isHuge ? styles.huge : styles.desktop)} style={{ '--columns': columns } as CSSProperties}>
      {tiles.map(({ widget: { id, load }, size, cell }) => {
        const Widget = lazyComponent(load);
        return (
          <div
            key={id}
            className={cx(styles.slot, styles.content)}
            data-widget={id}
            data-size={size}
            style={cell && { gridArea: `${cell.row + 1} / ${cell.col + 1} / span ${cell.rows} / span ${cell.cols}` }}
          >
            <ErrorBoundary subject="Виджет">
              <Suspense fallback={<Card />}>
                <Widget size={size} />
              </Suspense>
            </ErrorBoundary>
          </div>
        );
      })}
    </div>
  );
}
