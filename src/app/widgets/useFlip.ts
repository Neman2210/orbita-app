import { useLayoutEffect, useRef, type RefObject } from 'react';

/** Карточки плавно переезжают в новые ячейки. Перетаскиваемую двигает указатель, её не трогаем. */
export function useFlip(grid: RefObject<HTMLElement | null>, cells: unknown, enabled: boolean): void {
  const places = useRef(new Map<string, { left: number; top: number }>());

  useLayoutEffect(() => {
    const still = !enabled || matchMedia('(prefers-reduced-motion: reduce)').matches;
    for (const slot of grid.current?.querySelectorAll<HTMLElement>('[data-widget]') ?? []) {
      const id = slot.dataset.widget ?? '';
      const next = { left: slot.offsetLeft, top: slot.offsetTop };
      const last = places.current.get(id);
      places.current.set(id, next);
      if (still || !last || slot.dataset.dragging) continue;
      const [x, y] = [last.left - next.left, last.top - next.top];
      if (x === 0 && y === 0) continue;
      slot.firstElementChild?.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: 'none' }], {
        duration: 260,
        easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
      });
    }
  }, [grid, cells, enabled]);
}
