import { CircleAlert, CirclePlay, Clock, FolderGit2, GitCommitHorizontal, KeyRound, Play, Tag, WifiOff, type LucideIcon } from 'lucide-react';
import { useId, useState } from 'react';
import type { MetricSnapshot } from '@/data';
import { Button } from '@/design';
import { cx } from '@/lib/cx';
import { toIsoDate, type IsoDate } from '@/lib/date';
import type { SourceState } from './cache';
import { errorText, formatChange, formatDay, formatDelta, formatMoment, formatNumber, formatShort, formatWhen } from './format';
import { changeOf, currentOf, lastDays, pointsOf, runsOf, type Current } from './history';
import { LineChart } from './LineChart';
import { linkProps } from './openLink';
import styles from './SourcePanel.module.css';
import type { Adapter, AdapterId, ErrorKind, ItemKind, SourceError, SourceRef } from './sources';

const icons: Record<AdapterId, LucideIcon> = { github: FolderGit2, youtube: CirclePlay };
const itemIcons: Record<ItemKind, LucideIcon> = { release: Tag, commit: GitCommitHorizontal, video: Play };
const itemTitles: Record<ItemKind, string> = { release: 'Релиз', commit: 'Коммит', video: 'Видео' };
const errorIcons: Record<ErrorKind, LucideIcon> = {
  nokey: KeyRound, key: KeyRound, offline: WifiOff, limit: Clock, missing: CircleAlert, failed: CircleAlert,
};

const valueText = (current: Current) =>
  current.kind === 'value' ? formatShort(current.value) : current.kind === 'hidden' ? 'скрыто' : '–';

export function SourcePanel({
  adapter,
  source,
  state,
  hasKey,
  isBusy,
  snapshots,
  days,
  today,
  onKey,
}: {
  adapter: Adapter;
  source: SourceRef;
  state: SourceState | undefined;
  /** `undefined`, пока хранилище ключей не ответило. */
  hasKey: boolean | undefined;
  isBusy: boolean;
  snapshots: readonly MetricSnapshot[];
  days: number;
  today: IsoDate;
  onKey: () => void;
}) {
  const group = useId();
  const [chosen, setChosen] = useState<string | null>(null);
  const fetchedOn = state?.fetchedAt ? toIsoDate(new Date(state.fetchedAt)) : null;
  const rows = adapter.metrics.map((metric) => {
    const all = pointsOf(snapshots, source, metric.id);
    const points = lastDays(all, today, days);
    return { metric, points, current: currentOf(state, fetchedOn, all, metric.id), change: changeOf(points) };
  });
  const row = rows.find(({ metric }) => metric.id === chosen) ?? rows.find(({ current }) => current.kind === 'value') ?? rows[0];
  // Ключ удалили или забыли при перезапуске: это видно сразу, не дожидаясь запроса.
  const error: SourceError | null =
    adapter.needsKey && hasKey === false ? { kind: 'nokey', retryAt: null } : isBusy ? null : (state?.error ?? null);
  const latest = rows.flatMap(({ current }) => (current.kind === 'value' && current.date ? [current.date] : [])).sort().at(-1);
  const updated = state?.fetchedAt
    ? `Обновлено ${formatWhen(state.fetchedAt, today)}`
    : latest
      ? `Цифры за ${formatDay(latest)}`
      : 'Ещё не обновлялось';
  const Icon = icons[adapter.id];

  return (
    <div role="group" className={styles.panel} aria-label={`${adapter.title}: ${state?.name ?? source.ref}`} data-source={adapter.id} data-state={error?.kind ?? 'ok'}>
      <header className={styles.head}>
        <Icon size={18} aria-hidden />
        <a {...linkProps(state?.url ?? adapter.pageUrl(source.ref))} className={styles.name}>
          {state?.name ?? source.ref}
        </a>
        <span className={styles.updated} aria-live="polite">
          {isBusy ? 'Обновляется…' : updated}
        </span>
      </header>
      {error && <Problem adapter={adapter} error={error} today={today} onKey={onKey} />}
      <div className={styles.columns}>
        <div className={styles.side}>
          <div role="radiogroup" aria-label={`Показатель ${adapter.title}`} className={styles.metrics}>
            {rows.map(({ metric, current, change }) => (
              <label key={metric.id} className={styles.metric}>
                <input
                  type="radio"
                  name={group}
                  className="visually-hidden"
                  checked={metric.id === row?.metric.id}
                  onChange={() => setChosen(metric.id)}
                />
                <span className={styles.tile} data-metric={metric.id}>
                  <span className={styles.metricTitle}>{metric.title}</span>
                  <strong className={cx(current.kind !== 'value' && styles.none)}>
                    {current.kind === 'none' ? (
                      <>
                        <span aria-hidden>–</span>
                        <span className="visually-hidden">нет данных</span>
                      </>
                    ) : (
                      valueText(current)
                    )}
                  </strong>
                  <span className={styles.change}>
                    {current.kind === 'value' && change ? formatDelta(change.by) : '\u00a0'}
                  </span>
                </span>
              </label>
            ))}
          </div>
          {state && state.items.length > 0 && (
            <ul className={styles.items} aria-label={adapter.id === 'youtube' ? 'Последние видео' : 'Последнее в репозитории'}>
              {state.items.map((item) => {
                const ItemIcon = itemIcons[item.kind];
                return (
                  <li key={`${item.kind}:${item.url}`}>
                    <a {...linkProps(item.url)}>
                      <ItemIcon size={15} aria-hidden />
                      <span className={item.kind === 'video' ? 'visually-hidden' : styles.kind}>{itemTitles[item.kind]}</span>
                      <span className={styles.itemTitle} title={item.title}>
                        {item.title}
                      </span>
                      <time dateTime={item.at}>{formatMoment(item.at, today)}</time>
                    </a>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        {row && <Chart title={row.metric.title} note={row.metric.note} current={row.current} points={row.points} today={today} />}
      </div>
    </div>
  );
}

function Problem({ adapter, error, today, onKey }: { adapter: Adapter; error: SourceError; today: IsoDate; onKey: () => void }) {
  const { title, text } = errorText(adapter, error, today);
  const Icon = errorIcons[error.kind];
  const needsKey = ['nokey', 'key'].includes(error.kind) || (!adapter.needsKey && ['limit', 'missing'].includes(error.kind));
  return (
    <div className={styles.problem} role="status">
      <Icon size={18} aria-hidden />
      <p>
        <strong>{title}.</strong> {text}
      </p>
      {needsKey && (
        <Button size="sm" onClick={onKey}>
          {error.kind === 'nokey' ? 'Ввести ключ' : `Ключ ${adapter.title}`}
        </Button>
      )}
    </div>
  );
}

function Chart({
  title,
  note,
  current,
  points,
  today,
}: {
  title: string;
  note?: string;
  current: Current;
  points: ReturnType<typeof pointsOf>;
  today: IsoDate;
}) {
  if (points.length < 2) {
    return (
      <p className={styles.noChart}>
        {current.kind === 'hidden'
          ? 'Канал скрывает число подписчиков, поэтому графика нет.'
          : 'График появится, когда за этот период наберётся хотя бы два дня с цифрами.'}
      </p>
    );
  }
  const change = changeOf(points);
  const hasGaps = runsOf(points).length > 1;
  return (
    <div className={styles.chart}>
      <h3 className={styles.chartTitle}>
        {title}
        {change && <span>, {formatChange(change.by)} с {formatDay(change.since)}</span>}
      </h3>
      <LineChart points={points} today={today} label={title} />
      {(hasGaps || note) && (
        <p className={styles.note}>
          {hasGaps && 'Пунктир: дни, за которые цифр нет. '}
          {note}
        </p>
      )}
      <details className={styles.table}>
        <summary>Значения таблицей</summary>
        <div tabIndex={0} role="group" aria-label={`${title}, таблица`}>
          <table>
            <thead>
              <tr>
                <th scope="col">День</th>
                <th scope="col">{title}</th>
              </tr>
            </thead>
            <tbody>
              {points.toReversed().map(({ date, value }) => (
                <tr key={date}>
                  <td>{formatDay(date)}</td>
                  <td>{formatNumber(value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
