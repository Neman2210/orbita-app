import { createElement, useState } from 'react';
import type { SwatchName } from '@/data';
import { cx } from '@/lib/cx';
import { iconOf } from './icons';
import styles from './launcher.module.css';

/** Одна крупная кнопка: ярлык или набор. Пока открывается, второе нажатие не считается. */
export function Tile({
  title,
  icon,
  fallback,
  color,
  note,
  onOpen,
}: {
  title: string;
  icon: string | null;
  fallback: string;
  color: SwatchName | null;
  /** Почему ярлык сейчас не откроется. */
  note?: string;
  onOpen: () => Promise<void> | void;
}) {
  const [busy, setBusy] = useState(false);

  const open = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onOpen();
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      className={cx(styles.link, Boolean(note) && styles.missing)}
      aria-busy={busy}
      title={title}
      onClick={() => void open()}
    >
      {createElement(iconOf(icon, fallback), {
        size: 24,
        strokeWidth: 1.9,
        'aria-hidden': true,
        style: color ? { color: `var(--swatch-${color})` } : undefined,
      })}
      <span className={styles.name}>
        <span>{title}</span>
        {note && <small>{note}</small>}
      </span>
    </button>
  );
}
