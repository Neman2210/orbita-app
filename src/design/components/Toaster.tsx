import { CircleAlert, X } from 'lucide-react';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { cx } from '@/lib/cx';
import { Button, IconButton } from './Button';
import { toastStore, type ToastEntry } from './toast';
import styles from './Toaster.module.css';

const lifetime = 6_000;

/** Одна область на всё приложение, её рендерит оболочка. */
export function Toaster() {
  const entries = useSyncExternalStore(toastStore.subscribe, toastStore.read);
  return (
    <div role="status" aria-live="polite" className={styles.region}>
      {entries.map((entry) => (
        <Toast key={entry.id} {...entry} />
      ))}
    </div>
  );
}

function Toast({ id, text, tone = 'info', action }: ToastEntry) {
  const [held, setHeld] = useState(false);

  useEffect(() => {
    if (held) return;
    const timer = setTimeout(() => toastStore.dismiss(id), lifetime);
    return () => clearTimeout(timer);
  }, [id, held]);

  return (
    <div
      className={cx(styles.toast, tone === 'danger' && styles.danger)}
      onPointerEnter={() => setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
    >
      {tone === 'danger' && <CircleAlert size={18} aria-hidden />}
      <p>{text}</p>
      {action && (
        <Button
          size="sm"
          onClick={() => {
            toastStore.dismiss(id);
            action.onSelect();
          }}
        >
          {action.label}
        </Button>
      )}
      <IconButton size="sm" icon={X} label="Скрыть сообщение" onClick={() => toastStore.dismiss(id)} />
    </div>
  );
}
