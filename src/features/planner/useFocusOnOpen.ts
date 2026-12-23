import { useEffect, useRef, type RefObject } from 'react';

/** Фокус в поле при открытии окна. `autoFocus` не подходит: <dialog> сразу забирает фокус на первую кнопку. */
export function useFocusOnOpen<T extends HTMLElement>(enabled = true): RefObject<T | null> {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (enabled) ref.current?.focus();
  }, [enabled]);
  return ref;
}
