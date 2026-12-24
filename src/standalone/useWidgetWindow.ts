import { useEffect, useState } from 'react';
import { getPlatform, type WidgetWindowApi, type WidgetWindowState } from '@/platform';

/** Поля, в которых печатают. */
export const typingFields =
  'input:not([type=checkbox], [type=radio], [type=range]), textarea, select, [contenteditable=true]';
/** React успевает открыть окно или поставить курсор в поле. */
const settle = 80;

/**
 * Окно на рабочем столе Windows: что о нём знает main. В вебе всегда `null`.
 * `takesFocus: false`: страница «Сегодня», она остаётся внизу и без фокуса.
 */
export function useWidgetWindow({ takesFocus = true } = {}): { api: WidgetWindowApi; state: WidgetWindowState } | null {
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
    if (!api || !takesFocus) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onClick = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (document.activeElement?.matches(typingFields) || document.querySelector('dialog[open]')) {
          void api.focus().catch(() => undefined);
        }
      }, settle);
    };
    document.addEventListener('click', onClick);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('click', onClick);
    };
  }, [api, takesFocus]);

  // Окно открыли ради поля ввода, в том числе повторно.
  const typing = state?.typing ?? false;
  useEffect(() => {
    if (!typing) return;
    const focusField = () => document.querySelector<HTMLElement>(typingFields)?.focus();
    focusField();
    window.addEventListener('focus', focusField);
    return () => window.removeEventListener('focus', focusField);
  }, [typing]);

  return api && state ? { api, state } : null;
}
