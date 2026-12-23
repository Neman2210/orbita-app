import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { addDays, type IsoDate } from '@/lib/date';
import { formatDay, formatNumber, formatShort } from './format';
import { dayNumber, runsOf, scaleOf, type Point } from './history';
import styles from './LineChart.module.css';

/** Ось начинается с первого известного дня: пустой месяц слева ничего не говорит. Но не короче недели. */
function startOf(points: readonly Point[], today: IsoDate): IsoDate {
  const week = addDays(today, -6);
  const first = points[0]?.date ?? week;
  return first < week ? first : week;
}

function geometry(points: readonly Point[], today: IsoDate) {
  const from = startOf(points, today);
  const scale = scaleOf(points.map(({ value }) => value));
  const width = dayNumber(today) - dayNumber(from);
  const x = (date: IsoDate) => ((dayNumber(date) - dayNumber(from)) / width) * 100;
  const y = (value: number) => 100 - ((value - scale.min) / (scale.max - scale.min)) * 100;
  const path = (run: readonly Point[]) => run.map(({ date, value }) => `${x(date).toFixed(3)},${y(value).toFixed(3)}`).join(' ');
  return { from, scale, x, y, path };
}

/**
 * Одна линия. Дни без данных не ноль: сплошная линия там прерывается, концы соединяет бледный пунктир.
 * Точное значение: мышью, пальцем, стрелками или в таблице под графиком.
 */
export function LineChart({ points, today, label }: { points: readonly Point[]; today: IsoDate; label: string }) {
  const [active, setActive] = useState<number | null>(null);
  const plot = useRef<HTMLDivElement>(null);
  const isOpen = active !== null;
  // Выбранное пальцем остаётся, пока не коснутся другого места.
  useEffect(() => {
    if (!isOpen) return;
    const outside = ({ target }: Event) => {
      if (!plot.current?.contains(target as Node)) setActive(null);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [isOpen]);
  const { from, scale, x, y, path } = geometry(points, today);
  const runs = runsOf(points);
  const chosen = active === null ? undefined : points[Math.min(active, points.length - 1)];
  const last = points.at(-1);
  // Короткая запись только пока соседние деления не сливаются в одно.
  const short = scale.ticks.map(formatShort);
  const ticks = new Set(short).size === short.length ? short : scale.ticks.map(formatNumber);

  const pick = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const at = ((event.clientX - box.left) / box.width) * 100;
    let best = 0;
    points.forEach(({ date }, index) => {
      const known = points[best];
      if (known && Math.abs(x(date) - at) < Math.abs(x(known.date) - at)) best = index;
    });
    setActive(best);
  };
  const step = (event: KeyboardEvent) => {
    const end = points.length - 1;
    const current = active ?? end;
    const next = { ArrowLeft: active === null ? end : current - 1, ArrowRight: current + 1, Home: 0, End: end }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setActive(Math.min(end, Math.max(0, next)));
  };

  return (
    <div className={styles.chart}>
      <div className={styles.scale} aria-hidden>
        {ticks.map((text, index) => (
          <span key={text} style={{ top: `${y(scale.ticks[index] ?? 0)}%` }}>
            {text}
          </span>
        ))}
        {/* Держит ширину колонки. */}
        <span className={styles.widest}>{ticks.reduce((a, b) => (b.length > a.length ? b : a), '')}</span>
      </div>
      <div
        ref={plot}
        className={styles.plot}
        role="group"
        tabIndex={0}
        aria-label={`${label}, график. Стрелки влево и вправо выбирают день`}
        onPointerMove={pick}
        onPointerDown={pick}
        onPointerLeave={({ pointerType }) => {
          if (pointerType === 'mouse') setActive(null);
        }}
        onKeyDown={step}
        onBlur={() => setActive(null)}
      >
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
          {scale.ticks.map((tick) => (
            <line key={tick} x1="0" x2="100" y1={y(tick)} y2={y(tick)} className={styles.grid} />
          ))}
          {runs.slice(1).map((run, index) => {
            const [before, after] = [runs[index]?.at(-1), run[0]];
            return before && after && <polyline key={after.date} points={path([before, after])} className={styles.gap} />;
          })}
          {runs.map((run) => run.length > 1 && <polyline key={run[0]?.date} points={path(run)} className={styles.line} />)}
        </svg>
        {runs.map(
          ([only, next]) =>
            only && !next && <i key={only.date} className={styles.single} style={{ left: `${x(only.date)}%`, top: `${y(only.value)}%` }} />,
        )}
        {last && <i className={styles.dot} style={{ left: `${x(last.date)}%`, top: `${y(last.value)}%` }} />}
        {chosen && (
          <>
            <i className={styles.cross} style={{ left: `${x(chosen.date)}%` }} />
            <i className={styles.dot} style={{ left: `${x(chosen.date)}%`, top: `${y(chosen.value)}%` }} />
          </>
        )}
        <div aria-live="polite" className={styles.tip} hidden={!chosen} style={{ left: `${chosen ? x(chosen.date) : 0}%`, translate: `-${chosen ? x(chosen.date) : 0}% 0` }}>
          {chosen && (
            <>
              <strong>{formatNumber(chosen.value)}</strong> {formatDay(chosen.date)}
            </>
          )}
        </div>
      </div>
      <div className={styles.dates} aria-hidden>
        <span>{formatDay(from)}</span>
        <span>сегодня</span>
      </div>
    </div>
  );
}

/** Маленькая линия без осей для виджета. Те же правила: пропуск разрывает линию. */
export function Sparkline({ points, today }: { points: readonly Point[]; today: IsoDate }) {
  if (points.length < 2) return null;
  const { path } = geometry(points, today);
  return (
    <svg viewBox="-1 -6 102 112" preserveAspectRatio="none" aria-hidden className={styles.spark}>
      {runsOf(points).map((run, index, runs) => (
        <g key={run[0]?.date}>
          {index > 0 && <polyline points={path([...(runs[index - 1]?.slice(-1) ?? []), ...run.slice(0, 1)])} className={styles.gap} />}
          {run.length > 1 && <polyline points={path(run)} className={styles.line} />}
        </g>
      ))}
    </svg>
  );
}
