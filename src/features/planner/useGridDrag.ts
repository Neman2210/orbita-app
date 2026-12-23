import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import type { IsoDate } from '@/lib/date';
import { gridStep } from './actions';
import { minutesInDay } from './dates';
import type { PlanItem, TaskItem } from './items';

/** Где дело окажется, если отпустить. `start: null`: строка «весь день». */
export interface DragView {
  mode: 'move' | 'resize' | 'create';
  item: TaskItem | null;
  date: IsoDate;
  start: number | null;
  end: number | null;
}

/** Палец ждёт, чтобы не спорить с прокруткой: и для переноса, и для длины. */
const holdDelay = 320;
const holdSlack = 10;
const mouseSlack = 4;
const edge = 40;
const usualLength = 60;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const snap = (minutes: number) => Math.round(minutes / gridStep) * gridStep;
const contains = ({ left, right, top, bottom }: DOMRect, x: number, y: number) => x >= left && x <= right && y >= top && y <= bottom;

/** Клик, который браузер пришлёт сразу после переноса, не должен открыть дело. */
function swallowClick(): void {
  const stop = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
  };
  window.addEventListener('click', stop, { capture: true, once: true });
  setTimeout(() => window.removeEventListener('click', stop, { capture: true }), 60);
}

/**
 * Перенос, изменение длины и создание в сетке. Мышь: сразу. Палец: только после удержания, быстрый свайп
 * всегда прокручивает.
 * Исходная карточка остаётся на месте до конца: если её убрать, касание оборвётся.
 */
export function useGridDrag({
  scroller,
  onDrop,
}: {
  scroller: RefObject<HTMLElement | null>;
  /** Промис держит карточку на новом месте, пока правка не сохранится. */
  onDrop: (view: DragView) => Promise<unknown>;
}) {
  const [drag, setDrag] = useState<DragView | null>(null);
  const active = useRef(false);
  const stop = useRef<(() => void) | null>(null);

  // Прокрутку можно отменить только слушателем, который был до касания.
  useEffect(() => {
    const element = scroller.current;
    const block = (event: Event) => {
      if (active.current && event.cancelable) event.preventDefault();
    };
    element?.addEventListener('touchmove', block, { passive: false });
    element?.addEventListener('contextmenu', block);
    return () => {
      element?.removeEventListener('touchmove', block);
      element?.removeEventListener('contextmenu', block);
      stop.current?.();
    };
  }, [scroller]);

  function begin(event: ReactPointerEvent, mode: DragView['mode'], item: PlanItem | null): void {
    const root = scroller.current;
    const isTouch = event.pointerType === 'touch';
    if (event.button !== 0 || !event.isPrimary || !root || active.current) return;
    if (item?.kind === 'event' || (isTouch && mode === 'create')) return;

    stop.current?.();
    const { pointerId } = event;
    const origin = { x: event.clientX, y: event.clientY };
    const pointer = { ...origin };
    const listeners = new AbortController();
    const { signal } = listeners;
    let frame = 0;
    let hold = 0;
    let anchor = 0;
    let view: DragView | null = null;

    const columns = () => [...root.querySelectorAll<HTMLElement>('[data-day]')];
    /** День под указателем и минута в нём. */
    const spot = (at = pointer) => {
      const boxes = columns().map((element) => ({ day: element.dataset.day ?? '', box: element.getBoundingClientRect() }));
      const found = boxes.find(({ box }) => at.x < box.right) ?? boxes.at(-1);
      if (!found) return null;
      return { day: found.day, minute: ((at.y - found.box.top) / found.box.height) * minutesInDay };
    };
    const under = (selector: string, from: ParentNode) =>
      [...from.querySelectorAll<HTMLElement>(selector)].find((element) => contains(element.getBoundingClientRect(), pointer.x, pointer.y));

    const place = (): DragView | null => {
      const now = spot();
      if (!now) return view;
      if (mode === 'create') {
        const date = view?.date ?? now.day;
        const edgeOf = snap(clamp(now.minute, 0, minutesInDay));
        const start = Math.min(anchor, edgeOf, minutesInDay - gridStep);
        return { mode, item: null, date, start, end: Math.max(anchor, edgeOf, start + gridStep) };
      }
      if (item?.kind !== 'task') return null;
      if (mode === 'resize') {
        if (item.start === null) return null;
        return { mode, item, date: view?.date ?? item.date, start: item.start, end: clamp(snap(now.minute), item.start + gridStep, minutesInDay) };
      }
      // Полоса дней на телефоне: бросить на день, которого нет на экране.
      const chip = under('[data-drop-day]', document);
      if (chip) return { mode, item, date: chip.dataset.dropDay ?? item.date, start: item.start, end: item.end };
      const wholeDay = under('[data-all-day]', root);
      if (wholeDay) return { mode, item, date: wholeDay.dataset.allDay ?? item.date, start: null, end: null };
      const length = item.start === null ? usualLength : (item.end ?? item.start + gridStep) - item.start;
      const start = clamp(snap(now.minute - anchor), 0, minutesInDay - length);
      return { mode, item, date: now.day, start, end: item.start !== null && item.end === null ? null : start + length };
    };

    const update = () => {
      const next = place();
      if (!next || (view && next.date === view.date && next.start === view.start && next.end === view.end)) return;
      view = next;
      setDrag(next);
    };

    const tick = () => {
      const box = root.getBoundingClientRect();
      const head = root.querySelector('[data-head]')?.getBoundingClientRect().height ?? 0;
      const above = box.top + head + edge - pointer.y;
      const below = pointer.y - (box.bottom - edge);
      // Над шапкой не прокручиваем: там строка «весь день».
      if (above > 0 && above < edge) root.scrollTop -= above / 4;
      else if (below > 0) root.scrollTop += Math.min(below, edge) / 4;
      update();
      frame = requestAnimationFrame(tick);
    };

    const activate = () => {
      // Считаем от места нажатия: до порога указатель уже успел уйти.
      const now = spot(origin);
      if (!now) return;
      active.current = true;
      if (mode === 'create') anchor = Math.floor(now.minute / gridStep) * gridStep;
      else anchor = item?.start == null ? usualLength / 2 : clamp(now.minute - item.start, 0, usualLength * 24);
      tick();
    };

    const finish = (isDropped: boolean) => {
      listeners.abort();
      clearTimeout(hold);
      cancelAnimationFrame(frame);
      stop.current = null;
      const wasActive = active.current;
      active.current = false;
      if (!wasActive) return;
      swallowClick();
      const last = view;
      const isSame = last?.item && last.date === last.item.date && last.start === last.item.start && last.end === last.item.end;
      if (!isDropped || !last || isSame) {
        setDrag(null);
        return;
      }
      void onDrop(last).finally(() => {
        // Дать сохранённому прийти из базы, чтобы карточка не мигнула на старом месте.
        setTimeout(() => setDrag((current) => (current === last ? null : current)), 80);
      });
    };
    stop.current = () => finish(false);

    const mine = (run: (moved: PointerEvent) => void) => (moved: PointerEvent) => {
      if (moved.pointerId === pointerId) run(moved);
    };
    window.addEventListener(
      'pointermove',
      mine((moved) => {
        Object.assign(pointer, { x: moved.clientX, y: moved.clientY });
        if (active.current) return update();
        const distance = Math.hypot(pointer.x - origin.x, pointer.y - origin.y);
        if (isTouch) {
          if (distance > holdSlack) finish(false);
        } else if (distance > mouseSlack) activate();
      }),
      { signal },
    );
    window.addEventListener(
      'pointerup',
      mine((moved) => {
        Object.assign(pointer, { x: moved.clientX, y: moved.clientY });
        if (active.current) update();
        finish(true);
      }),
      { signal },
    );
    window.addEventListener('pointercancel', mine(() => finish(false)), { signal });
    window.addEventListener(
      'keydown',
      (pressed) => {
        if (pressed.key !== 'Escape' || !active.current) return;
        pressed.preventDefault();
        pressed.stopPropagation();
        finish(false);
        // Кнопку мыши ещё держат: её отпускание не должно открыть дело.
        window.addEventListener('pointerup', swallowClick, { once: true });
      },
      { capture: true, signal },
    );
    if (isTouch) hold = window.setTimeout(activate, holdDelay);
  }

  return { drag, begin };
}
