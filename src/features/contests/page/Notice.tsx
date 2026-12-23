import { CircleAlert, Info, WifiOff, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { Card } from '@/design';
import { cx } from '@/lib/cx';
import styles from './Notice.module.css';

const icons: Record<'info' | 'warning' | 'offline', LucideIcon> = { info: Info, warning: CircleAlert, offline: WifiOff };

/** Полоса над списком: что случилось и что можно сделать. */
export function Notice({
  tone,
  title,
  children,
  action,
}: {
  tone: keyof typeof icons;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  const Icon = icons[tone];
  return (
    <Card bodyClassName={styles.body}>
      <Icon size={18} className={cx(styles.icon, tone !== 'info' && styles.warning)} aria-hidden />
      <div className={styles.text}>
        <p className={styles.title}>{title}</p>
        {children && <p>{children}</p>}
      </div>
      {action}
    </Card>
  );
}
