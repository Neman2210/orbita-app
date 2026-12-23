import { Suspense, useCallback, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { ErrorBoundary } from '@/app/ErrorBoundary';
import type { LayoutDevice, WidgetSize } from '@/app/feature';
import { lazyComponent } from '@/app/lazy';
import { Card, showToast } from '@/design';
import { openSurfaces } from '@/design/theme/theme';
import { cx } from '@/lib/cx';
import { useIsPhone, useMediaQuery } from '@/lib/useMediaQuery';
import { EditBar } from './EditBar';
import { StartEditing } from './editing';
import { moveTo, patchItem } from './layout';
import { packBento } from './packBento';
import { grids, sizeTitles } from './sizes';
import { TileControls } from './TileControls';
import { useFlip } from './useFlip';
import { useTileDrag } from './useTileDrag';
import { useWidgetLayout } from './useWidgetLayout';
import styles from './WidgetGrid.module.css';

/** Сетка «Сегодня»: виджеты из реестра в порядке и размерах владельца. */
export function WidgetGrid() {
  const device = useIsPhone() ? 'phone' : 'desktop';
  return <DeviceGrid key={device} device={device} />;
}

const steps: Partial<Record<string, number>> = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 };

function DeviceGrid({ device }: { device: LayoutDevice }) {
  const { layout, change, replace, step: stepBy } = useWidgetLayout(device);
  const isNarrow = useMediaQuery('(max-width: 1099px)');
  const { columns, cells: cellOf } = grids[device === 'phone' ? 'phone' : isNarrow ? 'narrow' : 'wide'];

  const { state } = useLocation() as { state: { edit?: boolean } | null };
  const navigate = useNavigate();
  const [editing, setEditing] = useState(state?.edit === true);
  const [announcement, setAnnouncement] = useState('');
  /** Порядок на время переноса. Действует, пока не пришла новая сохранённая раскладка. */
  const [preview, setPreview] = useState<{ base: unknown; ids: string[]; dragged: string | null } | null>(null);
  const grid = useRef<HTMLDivElement>(null);
  const focusAfter = useRef<string | null>(null);

  const visible = layout?.visible;
  const ids = useMemo(() => (visible ?? []).map(({ widget }) => widget.id), [visible]);
  const live = preview?.base === visible ? preview : null;

  const cells = useMemo(() => {
    const sizes = new Map((visible ?? []).map(({ widget, size }) => [widget.id, size]));
    const items = (live?.ids ?? ids).map((id) => ({ id, ...cellOf[sizes.get(id) ?? 'M'] }));
    return new Map(packBento(items, columns).map((cell) => [cell.id, cell]));
  }, [visible, ids, live, cellOf, columns]);

  useFlip(grid, cells, editing);

  // Перестановка в DOM может снять фокус с кнопки, которой её вызвали.
  useLayoutEffect(() => {
    const id = focusAfter.current;
    if (!id) return;
    focusAfter.current = null;
    const slot = grid.current?.querySelector(`[data-widget="${CSS.escape(id)}"]`);
    slot?.querySelector<HTMLElement>('[data-grip]')?.focus({ preventScroll: true });
    slot?.scrollIntoView({ block: 'nearest' });
  }, [visible]);

  const titleOf = (id: string) => visible?.find(({ widget }) => widget.id === id)?.widget.title ?? '';

  const announcePlace = (id: string, place: number) =>
    setAnnouncement(`${titleOf(id)}: место ${place} из ${ids.length}`);

  const move = (id: string, targetId: string) => {
    announcePlace(id, ids.indexOf(targetId) + 1);
    void change((items) => moveTo(items, id, targetId));
  };

  const step = (id: string, delta: number) => {
    focusAfter.current = id;
    void stepBy(id, delta).then((place) => announcePlace(id, place));
  };

  const onPreview = useCallback(
    (next: string[] | null, dragged: string | null) => setPreview(next && { base: visible, ids: next, dragged }),
    [visible],
  );
  const startDrag = useTileDrag({ grid, ids, onPreview, onDrop: move });

  if (!layout || !visible) return null;

  const reset = () => {
    const { saved } = layout;
    void replace(null);
    showToast({
      text: 'Экран возвращён к исходному виду',
      action: { label: 'Отменить', onSelect: () => void replace(saved) },
    });
  };

  return (
    <StartEditing value={() => setEditing(true)}>
      {editing && (
        <EditBar
          device={device}
          hidden={layout.hidden}
          canReset={layout.saved !== null}
          onShow={(id) => {
            focusAfter.current = id;
            void change((items) => patchItem(items, id, { hidden: false }));
          }}
          onReset={reset}
          onDone={() => {
            setEditing(false);
            // Иначе обновление страницы снова открыло бы правку.
            if (state?.edit) void navigate('.', { replace: true, state: null });
          }}
        />
      )}
      <div
        ref={grid}
        className={cx(styles.grid, styles[device], editing && styles.editing)}
        style={{ '--columns': columns, '--veil': `${openSurfaces.editVeil}%` } as CSSProperties}
      >
        {visible.map(({ widget, size }, index) => {
          const { id, title, load } = widget;
          const cell = cells.get(id);
          const Widget = lazyComponent(load);
          return (
            <div
              key={id}
              className={styles.slot}
              data-widget={id}
              data-size={size}
              style={
                cell && {
                  gridArea: `${cell.row + 1} / ${cell.col + 1} / span ${cell.rows} / span ${cell.cols}`,
                }
              }
            >
              <div className={styles.tile}>
                <div className={styles.content} inert={editing}>
                  <ErrorBoundary subject="Виджет">
                    <Suspense fallback={<Card />}>
                      <Widget size={size} />
                    </Suspense>
                  </ErrorBoundary>
                </div>
                {editing && (
                  <TileControls
                    widget={widget}
                    size={size}
                    isFirst={index === 0}
                    isLast={index === visible.length - 1}
                    onDragStart={(event) => startDrag(event, id)}
                    onGripKey={(event: KeyboardEvent) => {
                      const delta = steps[event.key];
                      if (!delta) return;
                      event.preventDefault();
                      step(id, delta);
                    }}
                    onStep={(delta) => step(id, delta)}
                    onResize={(next: WidgetSize) => {
                      setAnnouncement(`${title}: размер ${sizeTitles[next].toLowerCase()}`);
                      void change((items) => patchItem(items, id, { size: next }));
                    }}
                    onHide={() => {
                      setAnnouncement(`${title}: виджет скрыт`);
                      focusAfter.current = ids[index + 1] ?? ids[index - 1] ?? null;
                      void change((items) => patchItem(items, id, { hidden: true }));
                    }}
                  />
                )}
              </div>
            </div>
          );
        })}
      </div>
      <p className="visually-hidden" role="status">
        {announcement}
      </p>
    </StartEditing>
  );
}
