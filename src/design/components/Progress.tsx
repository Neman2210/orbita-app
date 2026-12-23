import type { ReactNode } from 'react';
import { cx } from '@/lib/cx';
import styles from './Progress.module.css';

const share = (value: number) => Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));

interface ProgressProps {
  /** От 0 до 1. */
  value: number;
  /** Что измеряется: «Привычки за сегодня». */
  label: string;
  className?: string;
}

const ariaProgress = (label: string, value: number) => ({
  role: 'progressbar',
  'aria-label': label,
  'aria-valuemin': 0,
  'aria-valuemax': 100,
  'aria-valuenow': Math.round(share(value) * 100),
});

export function ProgressRing({
  value,
  label,
  size = 96,
  thickness = 8,
  className,
  children,
}: ProgressProps & {
  /** Пиксели или длина CSS: `min(60cqh, 30cqw)`. */
  size?: number | string;
  /** Толщина в процентах от диаметра. */
  thickness?: number;
  children?: ReactNode;
}) {
  const width = thickness;
  const radius = 50 - width / 2;
  const angle = share(value) * 2 * Math.PI - Math.PI / 2;
  return (
    <div className={cx(styles.ring, className)} style={{ width: size, height: size }} {...ariaProgress(label, value)}>
      <svg viewBox="0 0 100 100" aria-hidden>
        <circle cx="50" cy="50" r={radius} strokeWidth={width} className={styles.ringTrack} />
        <circle
          cx="50"
          cy="50"
          r={radius}
          strokeWidth={width}
          pathLength={1}
          strokeDasharray={`${share(value)} 1`}
          className={styles.ringValue}
        />
        {/* Спутник на орбите: конец дуги. */}
        <circle
          cx={50 + radius * Math.cos(angle)}
          cy={50 + radius * Math.sin(angle)}
          r={width * 0.72}
          className={styles.satellite}
        />
      </svg>
      {children && <div className={styles.ringContent}>{children}</div>}
    </div>
  );
}

export function ProgressBar({ value, label, className }: ProgressProps) {
  return (
    <div className={cx(styles.bar, className)} {...ariaProgress(label, value)}>
      <span style={{ width: `${share(value) * 100}%` }} />
    </div>
  );
}
