import { useCallback, useEffect, useLayoutEffect, useRef, type PointerEvent, type RefObject } from 'react';
import { moveTo } from './layout';

/** Ближе к краю экрана страница прокручивается сама. */
const scrollZone = 90;
const maxScrollStep = 14;

interface Drag {
  id: string;
  order: { id: string }[];
  follow: () => void;
  stop: (commit: boolean) => void;
}

/**
 * Перетаскивание карточек мышью, пальцем и пером.
 * Порядок меняется, когда указатель входит в другую карточку. Во время переноса порядок элементов
 * в DOM не трогаем: меняются только их ячейки, иначе браузер прервал бы касание.
 */
export function useTileDrag({
  grid,
  ids,
  onPreview,
  onDrop,
}: {
  grid: RefObject<HTMLElement | null>;
  ids: readonly string[];
  /** Порядок на время переноса, `null` после отмены. */
  onPreview: (ids: string[] | null, dragged: string | null) => void;
  onDrop: (id: string, targetId: string) => void;
}) {
  const active = useRef<Drag | null>(null);

  useEffect(() => () => active.current?.stop(false), []);

  // Ячейка только что переехала: карточка остаётся под указателем без скачка на один кадр.
  useLayoutEffect(() => active.current?.follow());

  return useCallback(
    (event: PointerEvent<HTMLElement>, id: string) => {
      const slots = new Map(
        [...(grid.current?.querySelectorAll<HTMLElement>('[data-widget]') ?? [])].map((slot) => [
          slot.dataset.widget ?? '',
          slot,
        ]),
      );
      const slot = slots.get(id);
      const tile = slot?.firstElementChild;
      if (!slot || !(tile instanceof HTMLElement) || active.current) return;
      event.preventDefault();

      const start = slot.getBoundingClientRect();
      const grab = { x: event.clientX - start.left, y: event.clientY - start.top };
      const pointer = { x: event.clientX, y: event.clientY };
      const { pointerId } = event;
      const listeners = new AbortController();
      let lastTarget: string | null = null;
      let frame = 0;

      const drag: Drag = {
        id,
        order: ids.map((item) => ({ id: item })),
        follow() {
          const cell = slot.getBoundingClientRect();
          tile.style.transform = `translate(${pointer.x - grab.x - cell.left}px, ${pointer.y - grab.y - cell.top}px)`;
        },
        stop(commit) {
          cancelAnimationFrame(frame);
          listeners.abort();
          active.current = null;
          const from = tile.style.transform;
          tile.style.transform = '';
          delete slot.dataset.dragging;
          if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
            tile.animate([{ transform: from }, { transform: 'none' }], { duration: 200, easing: 'ease-out' });
          }
          const place = drag.order.findIndex((item) => item.id === id);
          const target = ids[place];
          if (commit && target && target !== id) onDrop(id, target);
          else onPreview(null, null);
        },
      };

      const hitTest = () => {
        const target = [...slots].find(([, element]) => {
          const box = element.getBoundingClientRect();
          return pointer.x >= box.left && pointer.x <= box.right && pointer.y >= box.top && pointer.y <= box.bottom;
        })?.[0];
        if (target === undefined) return;
        // После обмена под указателем может оказаться та же соседка: без этого они мигали бы местами.
        if (target === id) lastTarget = null;
        else if (target !== lastTarget) {
          lastTarget = target;
          drag.order = moveTo(drag.order, id, target);
          onPreview(
            drag.order.map((item) => item.id),
            id,
          );
        }
      };

      const tick = () => {
        const above = scrollZone - pointer.y;
        const below = pointer.y - (innerHeight - scrollZone);
        const push = Math.max(above, below, 0) / scrollZone;
        if (push > 0) window.scrollBy(0, Math.min(1, push) * maxScrollStep * (above > below ? -1 : 1));
        hitTest();
        drag.follow();
        frame = requestAnimationFrame(tick);
      };

      const { signal } = listeners;
      const mine = (run: (moved: globalThis.PointerEvent) => void) => (moved: globalThis.PointerEvent) => {
        if (moved.pointerId === pointerId) run(moved);
      };
      window.addEventListener('pointermove', mine((moved) => Object.assign(pointer, { x: moved.clientX, y: moved.clientY })), { signal });
      window.addEventListener('pointerup', mine(() => drag.stop(true)), { signal });
      window.addEventListener('pointercancel', mine(() => drag.stop(false)), { signal });
      window.addEventListener(
        'keydown',
        (key) => {
          if (key.key === 'Escape') drag.stop(false);
        },
        { signal },
      );

      active.current = drag;
      slot.dataset.dragging = 'true';
      onPreview(ids.slice(), id);
      frame = requestAnimationFrame(tick);
    },
    [grid, ids, onDrop, onPreview],
  );
}
