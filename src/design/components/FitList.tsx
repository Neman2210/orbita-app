import type { ReactNode } from 'react';
import { cx } from '@/lib/cx';
import styles from './FitList.module.css';

/**
 * Список для виджетов: показывает столько строк, сколько помещается, и никогда не режет строку пополам.
 * Остальные строки не видны, поэтому кнопки и ссылки клади только в список, который точно помещается.
 */
export function FitList({
  columns = 1,
  className,
  children,
}: {
  columns?: 1 | 2;
  className?: string;
  /** Элементы <li>. */
  children: ReactNode;
}) {
  return <ul className={cx(styles.list, columns === 2 && styles.two, className)}>{children}</ul>;
}
