import { useEffect, useRef, type RefObject } from 'react';

/** Фокус в поле при открытии окна. `autoFocus` не подходит: <dialog> сразу забирает фокус на первую кнопку. */
export function useFocusOnOpen<T extends HTMLElement>(enabled = true): RefObject<T | null> {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (!enabled) return;
    // iPhone открывает приложение по нажатию в виджете: страница ещё скрыта, и клавиатура не появилась бы.
    const focus = () => {
      if (document.visibilityState === 'hidden') return;
      document.removeEventListener('visibilitychange', focus);
      ref.current?.focus();
    };
    document.addEventListener('visibilitychange', focus);
    focus();
    return () => document.removeEventListener('visibilitychange', focus);
  }, [enabled]);
  return ref;
}
