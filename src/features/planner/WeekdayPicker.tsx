import { weekdayNames, weekdayShort } from './recurrence';
import styles from './WeekdayPicker.module.css';

/** Дни недели, 1 = понедельник. Хотя бы один остаётся выбранным. */
export function WeekdayPicker({ value, onChange }: { value: readonly number[]; onChange: (value: number[]) => void }) {
  const toggle = (weekday: number) => {
    const next = value.includes(weekday) ? value.filter((day) => day !== weekday) : [...value, weekday].sort((a, b) => a - b);
    if (next.length > 0) onChange(next);
  };
  return (
    <div role="group" aria-label="Дни недели" className={styles.weekdays}>
      {weekdayNames.map((name, index) => (
        <label key={name}>
          <input type="checkbox" className="visually-hidden" aria-label={name} checked={value.includes(index + 1)} onChange={() => toggle(index + 1)} />
          <span aria-hidden>{weekdayShort(index + 1)}</span>
        </label>
      ))}
    </div>
  );
}
