import type { LucideIcon } from 'lucide-react';
import { useId } from 'react';
import type { SwatchName } from '@/data';
import { IconButton, SwatchPicker } from '@/design';
import styles from './SwatchButton.module.css';

/** Кнопка с палитрой. Окошко нативное: закрывается по Escape и клику мимо, фокус возвращается сам. */
export function SwatchButton({
  icon,
  label,
  value,
  onChange,
  onPicked,
}: {
  icon: LucideIcon;
  label: string;
  value: SwatchName | null;
  onChange: (color: SwatchName | null) => void;
  /** Цвет выбран мышью или пальцем, окошко закрылось. */
  onPicked?: () => void;
}) {
  const id = useId();
  return (
    <span className={styles.anchor}>
      <IconButton
        icon={icon}
        label={label}
        active={value !== null}
        aria-pressed={undefined}
        popoverTarget={id}
        // Кнопка не забирает фокус у текста: выделение и клавиатура телефона остаются.
        onMouseDown={(event) => event.preventDefault()}
        style={value ? { color: `var(--swatch-${value})` } : undefined}
      />
      <div
        id={id}
        popover="auto"
        role="dialog"
        aria-label={label}
        className={styles.popover}
        onBeforeToggle={(event) => {
          const from = event.currentTarget.parentElement?.getBoundingClientRect();
          if (event.newState !== 'open' || !from) return;
          event.currentTarget.style.setProperty('--x', `${from.left}px`);
          event.currentTarget.style.setProperty('--y', `${from.bottom + 6}px`);
        }}
        onClick={(event) => {
          // Стрелки на клавиатуре перебирают цвета, окошко при этом остаётся.
          if (event.detail === 0 || !(event.target as Element).closest('label')) return;
          const popover = event.currentTarget;
          setTimeout(() => {
            popover.hidePopover();
            onPicked?.();
          });
        }}
      >
        <SwatchPicker label={label} value={value} onChange={onChange} />
      </div>
    </span>
  );
}
