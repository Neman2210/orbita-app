import { SegmentedControl, Slider } from '@/design';
import { openSurfaces } from '@/design/theme/theme';
import { backgroundModes, modeTitles, setBackground, useBackground } from './background';
import styles from './BackgroundControls.module.css';

/** Фон окна в настройках цвета. Только на ПК: на iPhone и в вебе обоев за окном не видно. */
export function BackgroundControls() {
  const { supported, choice, problem } = useBackground();
  if (!supported) return null;
  const { min, max } = openSurfaces.strength;
  return (
    <div className={styles.controls}>
      <p className={styles.title}>Фон окна</p>
      <SegmentedControl
        label="Фон окна"
        value={choice.mode}
        onChange={(mode) => void setBackground({ ...choice, mode })}
        options={backgroundModes.map((mode) => ({ value: mode, label: modeTitles[mode] }))}
      />
      {choice.mode !== 'solid' && problem && (
        <p role="status" className={styles.problem}>
          {problem}
        </p>
      )}
      {choice.mode !== 'solid' && !problem && (
        <Slider
          label="Затемнение обоев"
          value={choice.strength}
          min={min}
          max={max}
          step={5}
          format={(value) => `${value}%`}
          onChange={(strength) => void setBackground({ ...choice, strength })}
        />
      )}
    </div>
  );
}
