import { Check } from 'lucide-react';
import { useId, type ComponentProps, type ReactNode } from 'react';
import { swatchNames, type SwatchName } from '@/data';
import { cx } from '@/lib/cx';
import styles from './Choice.module.css';

type NativeInput = Omit<ComponentProps<'input'>, 'type' | 'children' | 'onChange' | 'checked'>;

interface ToggleBase extends NativeInput {
  checked: boolean;
  onChange: (checked: boolean) => void;
}

export function Checkbox({
  label,
  hideLabel,
  checked,
  onChange,
  className,
  color,
  ...rest
}: ToggleBase & { label: ReactNode; hideLabel?: boolean; color?: SwatchName | null }) {
  return (
    <label className={cx(styles.checkbox, className)}>
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="visually-hidden"
        {...rest}
      />
      <span className={styles.box} style={color ? { color: `var(--swatch-${color})` } : undefined}>
        <Check size={13} strokeWidth={3.4} aria-hidden />
      </span>
      <span className={hideLabel ? 'visually-hidden' : styles.checkboxLabel}>{label}</span>
    </label>
  );
}

export function Toggle({ label, hint, checked, onChange, className, ...rest }: ToggleBase & { label: string; hint?: string }) {
  const id = useId();
  return (
    <label className={cx(styles.toggle, className)}>
      <span className={styles.toggleText}>
        <span id={id}>{label}</span>
        {hint && (
          <span id={`${id}-hint`} className={styles.hint}>
            {hint}
          </span>
        )}
      </span>
      <input
        type="checkbox"
        role="switch"
        aria-labelledby={id}
        aria-describedby={hint ? `${id}-hint` : undefined}
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="visually-hidden"
        {...rest}
      />
      <span className={styles.rail} aria-hidden />
    </label>
  );
}

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
}

export function SegmentedControl<T extends string>({
  label,
  options,
  value,
  onChange,
  className,
}: {
  label: string;
  options: readonly SegmentOption<T>[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
}) {
  const name = useId();
  return (
    <div role="radiogroup" aria-label={label} className={cx(styles.segments, className)}>
      {options.map((option) => (
        <label key={option.value} className={styles.segment}>
          <input
            type="radio"
            name={name}
            value={option.value}
            checked={option.value === value}
            onChange={() => onChange(option.value)}
            className="visually-hidden"
          />
          <span>{option.label}</span>
        </label>
      ))}
    </div>
  );
}

const swatchTitles: Record<SwatchName, string> = {
  red: 'Красный',
  orange: 'Оранжевый',
  yellow: 'Жёлтый',
  green: 'Зелёный',
  cyan: 'Бирюзовый',
  blue: 'Синий',
  violet: 'Фиолетовый',
  pink: 'Розовый',
  gray: 'Серый',
};

/** Цвет пометки записи. В CSS: `var(--swatch-<имя>)`. */
export function SwatchPicker({
  label,
  value,
  onChange,
}: {
  label: string;
  value: SwatchName | null;
  onChange: (value: SwatchName | null) => void;
}) {
  const name = useId();
  return (
    <div role="radiogroup" aria-label={label} className={styles.swatches}>
      {[null, ...swatchNames].map((swatch) => (
        <label
          key={swatch ?? 'none'}
          title={swatch ? swatchTitles[swatch] : 'Без цвета'}
          className={cx(styles.swatch, !swatch && styles.noSwatch)}
          style={swatch ? { color: `var(--swatch-${swatch})` } : undefined}
        >
          <input
            type="radio"
            name={name}
            checked={value === swatch}
            onChange={() => onChange(swatch)}
            className="visually-hidden"
          />
          <span className="visually-hidden">{swatch ? swatchTitles[swatch] : 'Без цвета'}</span>
        </label>
      ))}
    </div>
  );
}
