import type { ComponentProps, ReactNode } from 'react';
import { useId } from 'react';
import { cx } from '@/lib/cx';
import styles from './Field.module.css';

interface FieldProps {
  label: string;
  /** Подпись только для экранного диктора: назначение поля понятно из окружения. */
  hideLabel?: boolean;
  hint?: ReactNode;
  error?: string | null;
}

function useField({ label, hideLabel, hint, error }: FieldProps) {
  const id = useId();
  const note = error ?? hint;
  return {
    control: {
      id,
      'aria-invalid': error ? true : undefined,
      'aria-describedby': note ? `${id}-note` : undefined,
    },
    wrap: (control: ReactNode, className?: string) => (
      <div className={cx(styles.field, className)}>
        <label htmlFor={id} className={hideLabel ? 'visually-hidden' : styles.label}>
          {label}
        </label>
        {control}
        {note && (
          <p id={`${id}-note`} className={cx(styles.note, Boolean(error) && styles.error)}>
            {note}
          </p>
        )}
      </div>
    ),
  };
}

export function Input({
  label,
  hideLabel,
  hint,
  error,
  className,
  ...rest
}: FieldProps & Omit<ComponentProps<'input'>, 'id'>) {
  const { control, wrap } = useField({ label, hideLabel, hint, error });
  return wrap(<input {...control} className={styles.control} autoComplete="off" {...rest} />, className);
}

export function Textarea({
  label,
  hideLabel,
  hint,
  error,
  className,
  ...rest
}: FieldProps & Omit<ComponentProps<'textarea'>, 'id'>) {
  const { control, wrap } = useField({ label, hideLabel, hint, error });
  return wrap(<textarea {...control} className={cx(styles.control, styles.textarea)} rows={3} {...rest} />, className);
}
