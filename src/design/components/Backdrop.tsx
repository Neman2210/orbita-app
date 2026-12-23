import styles from './Backdrop.module.css';

/** Статичный фон: свечение, кромка планеты и орбиты. Рисуется один раз, ничего не анимирует. */
export function Backdrop() {
  return (
    <div className={styles.backdrop} aria-hidden>
      <svg className={styles.orbits} viewBox="0 0 1000 1000">
        <circle cx="500" cy="500" r="300" />
        <circle cx="500" cy="500" r="392" />
        <circle cx="500" cy="500" r="498" />
      </svg>
    </div>
  );
}
