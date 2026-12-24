import { GripVertical, MoveHorizontal, Scaling, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useRef, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import type { WidgetSize } from '@/app/feature';
import { sizeTitles } from '@/app/widgets/sizes';
import { IconButton, showToast } from '@/design';
import { cx } from '@/lib/cx';
import { openSurfaces } from '@/design/theme/theme';
import type { WidgetShift, WidgetWindowApi } from '@/platform';
import styles from './StandaloneWidget.module.css';

/** Страница «Сегодня» двигается по пикселям, виджет по клеткам. */
const pageStep = 20;
const arrows: Partial<Record<string, readonly [number, number]>> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/** Правка виджета прямо на рабочем столе. Мышью тащат за любое место, с клавиатуры двигают стрелками. */
export function WidgetEditor({
  api,
  title = 'Виджет',
  sizes = [],
  size,
  page,
}: {
  api: WidgetWindowApi;
  title?: string | undefined;
  sizes?: readonly WidgetSize[] | undefined;
  size: WidgetSize;
  /** Вся страница «Сегодня»: у неё есть и левая ручка, значки рабочего стола обычно слева. */
  page?: boolean;
}) {
  const stop = useRef<(() => void) | null>(null);
  const report = useCallback(() => {
    const show = () => showToast({ text: 'Не получилось сохранить. Попробуй ещё раз.', tone: 'danger' });
    // Правку закончили из настроек посреди переноса: main отказал, но сохранять уже нечего, окно вернулось на место.
    void api.get().then(({ editing }) => void (editing && show()), show);
  }, [api]);
  useEffect(() => () => stop.current?.(), []);
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      // Escape во время переноса отменяет только перенос.
      if (event.key === 'Escape' && !stop.current) void api.finishEditing().catch(report);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [api, report]);

  const next = sizes[(sizes.indexOf(size) + 1) % sizes.length];

  const startDrag = (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0 || !(event.target instanceof Element) || stop.current) return;
    if (event.target.closest('button:not([data-mode])')) return;
    const handle = event.target.closest<HTMLElement>('[data-mode]')?.dataset.mode;
    const mode: WidgetShift['mode'] = handle === 'resize' || handle === 'left' ? handle : 'move';
    // Координаты экрана: страница едет вместе с окном, и `clientX` почти не менялся бы.
    const from = { x: event.screenX, y: event.screenY };
    let shift: WidgetShift = { mode, dx: 0, dy: 0 };
    let sending = false;
    let sent = shift;
    const { pointerId } = event;
    const surface: HTMLElement = event.currentTarget;
    surface.setPointerCapture(pointerId);
    const listeners = new AbortController();
    const { signal } = listeners;

    // Следующий сдвиг уходит после ответа на прошлый: очередь не копится.
    const send = async () => {
      if (sending) return;
      sending = true;
      while (sent !== shift && !signal.aborted) {
        sent = shift;
        await api.drag(shift, false).catch(() => undefined);
      }
      sending = false;
    };
    const finish = (keep: boolean) => {
      listeners.abort();
      stop.current = null;
      if (surface.hasPointerCapture(pointerId)) surface.releasePointerCapture(pointerId);
      void api.drag(keep ? shift : { mode, dx: 0, dy: 0 }, true).catch(report);
    };
    const track = (moved: globalThis.PointerEvent) => {
      shift = { mode, dx: moved.screenX - from.x, dy: moved.screenY - from.y };
    };
    surface.addEventListener('pointermove', (moved) => (track(moved), void send()), { signal });
    surface.addEventListener('pointerup', (moved) => (track(moved), finish(true)), { signal });
    surface.addEventListener('pointercancel', () => finish(false), { signal });
    window.addEventListener('keydown', (key) => key.key === 'Escape' && finish(false), { signal });
    stop.current = () => finish(false);
  };

  const onArrows = (mode: WidgetShift['mode']) => (event: KeyboardEvent) => {
    const by = arrows[event.key];
    if (!by) return;
    event.preventDefault();
    const step = page ? pageStep : 1;
    void api.drag({ mode, dx: by[0] * step, dy: by[1] * step, cells: !page }, true).catch(report);
  };

  return (
    <div
      className={cx(styles.editor, page && styles.editorPage)}
      style={{ '--veil': `${openSurfaces.editVeil}%` } as CSSProperties}
      role="group"
      aria-label={`Правка: ${title}`}
      onPointerDown={startDrag}
    >
      <div className={styles.bar}>
        <button
          type="button"
          data-mode="move"
          className={styles.grip}
          aria-label={`Переместить «${title}». Стрелки двигают`}
          title="Перетащи или нажимай стрелки"
          onKeyDown={onArrows('move')}
        >
          <GripVertical size={18} aria-hidden />
        </button>
        {next && next !== size && (
          <button
            type="button"
            className={styles.size}
            aria-label={`Размер: ${sizeTitles[size].toLowerCase()}. Сменить на ${sizeTitles[next].toLowerCase()}`}
            title={`${sizeTitles[size]}. Сменить размер`}
            onClick={() =>
              void api.resize(next).then((result) => {
                if (!result.ok) showToast({ text: result.message, tone: 'danger' });
              }, report)
            }
          >
            {size}
          </button>
        )}
        <IconButton size="sm" icon={Trash2} label={`Убрать «${title}» с рабочего стола`} onClick={() => void api.remove().catch(report)} />
      </div>
      {page && (
        <button
          type="button"
          data-mode="left"
          className={cx(styles.corner, styles.left)}
          aria-label={`Отодвинуть левый край «${title}». Стрелки двигают`}
          title="Потяни или нажимай стрелки"
          onKeyDown={onArrows('left')}
        >
          <MoveHorizontal size={16} aria-hidden />
        </button>
      )}
      <button
        type="button"
        data-mode="resize"
        className={styles.corner}
        aria-label={`Растянуть «${title}». Стрелки меняют ширину и высоту`}
        title="Потяни или нажимай стрелки"
        onKeyDown={onArrows('resize')}
      >
        <Scaling size={16} aria-hidden />
      </button>
    </div>
  );
}
