import { useId, type CSSProperties } from 'react';
import { BackgroundControls } from '@/app/background/BackgroundControls';
import { useTheme } from '@/app/theme/useTheme';
import { buildTheme, presetNames, presets, type ThemeChoice } from '@/design/theme/theme';
import styles from './settings.module.css';

const preview = (choice: ThemeChoice): CSSProperties => {
  const theme = buildTheme(choice);
  return { '--from': theme['--vivid'], '--to': theme['--vivid-bottom'], '--base': theme['--bg'] } as CSSProperties;
};

const palettes = [
  ...presetNames.map((preset) => ({ preset, title: presets[preset].title })),
  { preset: 'custom' as const, title: 'Свой цвет' },
];

export default function ThemeSection() {
  const [theme, setTheme] = useTheme();
  const name = useId();

  return (
    <>
      <div role="radiogroup" aria-label="Палитра" className={styles.palettes}>
        {palettes.map(({ preset, title }) => (
          <label key={preset} className={styles.palette}>
            <input
              type="radio"
              name={name}
              value={preset}
              checked={theme.preset === preset}
              onChange={() => setTheme({ ...theme, preset })}
              className="visually-hidden"
            />
            <span className={styles.preview} style={preview({ ...theme, preset })} aria-hidden />
            {title}
          </label>
        ))}
      </div>
      {theme.preset === 'custom' && (
        <label className={styles.custom}>
          <input
            type="color"
            value={theme.custom}
            onChange={(event) => setTheme({ preset: 'custom', custom: event.target.value })}
          />
          <span>
            Выбрать цвет
            <small>Яркость подстроится, чтобы текст оставался читаемым.</small>
          </span>
        </label>
      )}
      <BackgroundControls />
    </>
  );
}
