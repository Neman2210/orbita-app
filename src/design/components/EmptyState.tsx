import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { cx } from '@/lib/cx';
import styles from './EmptyState.module.css';

export function EmptyState({
  icon: Icon,
  title,
  text,
  action,
  compact,
  className,
}: {
  icon?: LucideIcon;
  title: string;
  text?: ReactNode;
  action?: ReactNode;
  /** Внутри карточки: без рисунка, прижато влево. */
  compact?: boolean;
  className?: string;
}) {
  return (
    <div className={cx(styles.empty, compact && styles.compact, className)}>
      {Icon && !compact && (
        <span className={styles.orbit} aria-hidden>
          <Icon size={24} strokeWidth={1.8} />
        </span>
      )}
      <p className={styles.title}>{title}</p>
      {text && <p className={styles.text}>{text}</p>}
      {action && <div className={styles.action}>{action}</div>}
    </div>
  );
}
