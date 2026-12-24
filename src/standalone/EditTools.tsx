import { Check, GripVertical, LayoutDashboard, Undo2 } from 'lucide-react';
import { useEffect, useLayoutEffect, useState, type PointerEvent } from 'react';
import { useThemeSync } from '@/app/theme/useTheme';
import { Button } from '@/design';
import { getPlatform, type WidgetShift } from '@/platform';
import { useWidgetWindow } from './useWidgetWindow';
import styles from './StandaloneWidget.module.css';

const failed = 'Не получилось. Попробуй ещё раз.';
const messageFor = 6_000;

/** Плавающая панель правки: выход из неё должен быть виден всегда, даже если виджеты закрыли «Орбиту». */
export function EditPanel() {
  useThemeSync();
  const desktop = useWidgetWindow({ takesFocus: false });
  // Не из `desktop`: «Готово» и Escape работают и до первого ответа main.
  const api = getPlatform().desktop?.widgetWindow;
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(null), messageFor);
    return () => clearTimeout(timer);
  }, [message]);
  // До первой отрисовки: кто увидел панель, у того Escape уже работает.
  useLayoutEffect(() => {
    if (!api) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') void api.finishEditing().catch(() => setMessage(failed));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [api]);

  const startDrag = (event: PointerEvent<HTMLElement>) => {
    if (!api || event.button !== 0 || !(event.target instanceof Element) || event.target.closest('button')) return;
    const surface: HTMLElement = event.currentTarget;
    const from = { x: event.screenX, y: event.screenY };
    const listeners = new AbortController();
    const { signal } = listeners;
    surface.setPointerCapture(event.pointerId);
    const send = (moved: globalThis.PointerEvent, done: boolean) => {
      const shift: WidgetShift = { mode: 'move', dx: moved.screenX - from.x, dy: moved.screenY - from.y };
      void api.drag(shift, done).catch(() => undefined);
    };
    const finish = (moved: globalThis.PointerEvent) => (listeners.abort(), send(moved, true));
    surface.addEventListener('pointermove', (moved) => send(moved, false), { signal });
    surface.addEventListener('pointerup', finish, { signal });
    surface.addEventListener('pointercancel', finish, { signal });
  };

  return (
    <main className={styles.panelWindow}>
      <div role="toolbar" aria-label="Правка виджетов" title="Панель можно сдвинуть" className={styles.panel} onPointerDown={startDrag}>
        <GripVertical size={18} aria-hidden />
        <Button variant="primary" icon={Check} onClick={() => void api?.finishEditing().catch(() => setMessage(failed))}>
          Готово
        </Button>
        {!message && (
          <>
            <Button
              variant="ghost"
              icon={LayoutDashboard}
              onClick={() =>
                void api?.arrange().then(
                  (result) => setMessage(result.ok ? null : result.message),
                  () => setMessage(failed),
                )
              }
            >
              Разложить ровно
            </Button>
            <Button
              variant="ghost"
              icon={Undo2}
              disabled={!desktop?.state.canRestore}
              onClick={() => void api?.restore().catch(() => setMessage(failed))}
            >
              Вернуть как было
            </Button>
          </>
        )}
        <p role="status" hidden={!message}>
          {message}
        </p>
      </div>
    </main>
  );
}

export function DropShadow() {
  useThemeSync();
  return <div className={styles.shadow} />;
}
