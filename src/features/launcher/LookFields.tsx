import { useId } from 'react';
import type { SwatchName } from '@/data';
import { SwatchPicker } from '@/design';
import { icons } from './icons';
import styles from './launcher.module.css';

/** Значок и цвет, общие для ярлыка и набора. */
export function LookFields({
  icon,
  color,
  onIcon,
  onColor,
}: {
  icon: string;
  color: SwatchName | null;
  onIcon: (icon: string) => void;
  onColor: (color: SwatchName | null) => void;
}) {
  const name = useId();
  return (
    <>
      <fieldset className={styles.group}>
        <legend>Значок</legend>
        <div className={styles.icons} style={color ? { color: `var(--swatch-${color})` } : undefined}>
          {Object.entries(icons).map(([key, { icon: Icon, title }]) => (
            <label key={key} className={styles.iconChoice} title={title}>
              <input
                type="radio"
                name={name}
                className="visually-hidden"
                aria-label={title}
                checked={key === icon}
                onChange={() => onIcon(key)}
              />
              <Icon size={20} strokeWidth={1.9} aria-hidden />
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className={styles.group}>
        <legend>Цвет</legend>
        <SwatchPicker label="Цвет" value={color} onChange={onColor} />
      </fieldset>
    </>
  );
}
