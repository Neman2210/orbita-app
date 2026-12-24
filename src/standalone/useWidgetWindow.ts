import { useEffect, useState } from 'react';
import { getPlatform, type WidgetWindowApi, type WidgetWindowState } from '@/platform';

const typing = 'input:not([type=checkbox], [type=radio], [type=range]), textarea, select, [contenteditable=true]';
/** React успевает открыть окно или поставить курсор в поле. */
const settle = 80;

/** Окно на рабочем столе Windows: что о нём знает main. В вебе всегда `null`. */
export function useWidgetWindow(): { api: WidgetWindowApi; state: WidgetWindowState } | null {
  const api = getPlatform().desktop?.widgetWindow;
  const [state, setState] = useState<WidgetWindowState | null>(null);

  useEffect(() => {
    if (!api) return;
    let fresh = false;
    const unsubscribe = api.onState((next) => {
      fresh = true;
      setState(next);
    });
    // Адрес мог открыть и не виджет рабочего стола: тогда main отказывает, и окно живёт по адресу.
    api.get().then(
      (first) => {
        if (!fresh) setState(first);
      },
      () => undefined,
    );
    return unsubscribe;
  }, [api]);

  // Окно не активируется, чтобы не всплывать над другими. Для ввода текста и окон с Escape фокус всё же нужен.
  useEffect(() => {
    if (!api) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onClick = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (document.activeElement?.matches(typing) || document.querySelector('dialog[open]')) {
          void api.focus().catch(() => undefined);
        }
      }, settle);
    };
    document.addEventListener('click', onClick);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('click', onClick);
    };
  }, [api]);

  return api && state ? { api, state } : null;
}
