import type { LucideIcon } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { cx } from '@/lib/cx';
import styles from './Card.module.css';

export interface CardProps {
  /** Короткая подпись карточки. Она же заголовок для экранного диктора. */
  caption?: string;
  icon?: LucideIcon;
  /** Справа в шапке: счётчик, кнопка, меню. */
  action?: ReactNode;
  /** `plain`: обычная, `tinted`: с тоном снизу, `vivid`: насыщенная, не больше одной-двух на экран. */
  tone?: 'plain' | 'tinted' | 'vivid';
  headingLevel?: 'h2' | 'h3';
  className?: string;
  bodyClassName?: string;
  children?: ReactNode;
}

export function Card({
  caption,
  icon: Icon,
  action,
  tone = 'plain',
  headingLevel: Heading = 'h2',
  className,
  bodyClassName,
  children,
}: CardProps) {
  const headingId = useId();
  return (
    <section aria-labelledby={caption ? headingId : undefined} className={cx(styles.card, styles[tone], className)}>
      {(caption || action) && (
        <header className={styles.header}>
          {Icon && (
            <span className={styles.icon}>
              <Icon size={14} strokeWidth={2.4} aria-hidden />
            </span>
          )}
          {caption && (
            <Heading id={headingId} className={styles.caption}>
              {caption}
            </Heading>
          )}
          {action && <div className={styles.action}>{action}</div>}
        </header>
      )}
      <div className={cx(styles.body, bodyClassName)}>{children}</div>
    </section>
  );
}
