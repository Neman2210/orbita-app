import type { LucideIcon } from 'lucide-react';
import type { ComponentProps } from 'react';
import { cx } from '@/lib/cx';
import styles from './Button.module.css';

export interface ButtonProps extends ComponentProps<'button'> {
  /** `primary`: главное действие экрана, одно на экран. */
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md';
  icon?: LucideIcon;
}

export function Button({
  variant = 'secondary',
  size = 'md',
  icon: Icon,
  className,
  children,
  type = 'button',
  ...rest
}: ButtonProps) {
  return (
    <button type={type} className={cx(styles.button, styles[variant], styles[size], className)} {...rest}>
      {Icon && <Icon size={size === 'sm' ? 15 : 17} strokeWidth={2.2} aria-hidden />}
      {children}
    </button>
  );
}

export interface IconButtonProps extends Omit<ComponentProps<'button'>, 'children'> {
  icon: LucideIcon;
  /** Имя для экранного диктора и подсказка. */
  label: string;
  size?: 'sm' | 'md';
  active?: boolean;
}

export function IconButton({
  icon: Icon,
  label,
  size = 'md',
  active,
  className,
  type = 'button',
  ...rest
}: IconButtonProps) {
  return (
    <button
      type={type}
      aria-label={label}
      title={label}
      aria-pressed={active}
      className={cx(styles.iconButton, size === 'sm' && styles.iconSm, active && styles.active, className)}
      {...rest}
    >
      <Icon size={size === 'sm' ? 16 : 19} strokeWidth={2} aria-hidden />
    </button>
  );
}
