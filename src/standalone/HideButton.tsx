import { Eye, EyeOff } from 'lucide-react';
import { useThemeSync } from '@/app/theme/useTheme';
import { useWidgetWindow } from './useWidgetWindow';
import styles from './StandaloneWidget.module.css';

/** Полоска у края экрана: одно нажатие прячет все виджеты со стола, второе возвращает. */
export function HideButton() {
  useThemeSync();
  const desktop = useWidgetWindow({ takesFocus: false });
  if (!desktop) return null;
  const { hidden } = desktop.state;
  const label = hidden ? 'Показать виджеты' : 'Скрыть виджеты';
  const Icon = hidden ? Eye : EyeOff;
  return (
    <button
      type="button"
      className={styles.hide}
      aria-label={label}
      title={label}
      onClick={({ detail }) => {
        // Двойное нажатие по привычке не возвращает то, что только что спрятали.
        if (detail < 2) void desktop.api.setHidden(!hidden).catch(() => undefined);
      }}
    >
      <Icon size={10} aria-hidden />
    </button>
  );
}
