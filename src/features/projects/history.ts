import { atomically, metricSnapshotId, repos, type MetricSnapshot, type Project } from '@/data';
import { addDays, type IsoDate } from '@/lib/date';
import type { SourceState } from './cache';
import type { SourceRef } from './sources';

/**
 * Записывает цифры дня. id выводится из проекта, источника, показателя и даты: второй запрос за день обновляет
 * ту же запись, а два устройства не создают дублей. Неизменившееся не переписывается, чтобы не гонять синхронизацию.
 */
export async function saveSnapshots(
  project: Project,
  { type, ref }: SourceRef,
  values: Readonly<Record<string, number>>,
  date: IsoDate,
  /** Дописать только недостающее: цифра с другого устройства может быть свежее нашего кеша. */
  onlyMissing = false,
): Promise<void> {
  await atomically(async () => {
    // Пока шёл запрос, проект могли удалить, а источник убрать.
    const current = await repos.projects.get(project.id);
    if (!current || current.deletedAt !== null) return;
    if (!current.sources.some((source) => source.type === type && source.ref === ref)) return;
    for (const [metric, value] of Object.entries(values)) {
      const fields = { projectId: project.id, source: type, ref, metric, date };
      const id = metricSnapshotId(fields);
      const known = await repos.metricSnapshots.get(id);
      if (known?.deletedAt === null && (onlyMissing || known.value === value)) continue;
      await repos.metricSnapshots.upsert(id, { ...fields, value });
    }
  });
}

export interface Point {
  date: IsoDate;
  value: number;
}

export const pointsOf = (snapshots: readonly MetricSnapshot[], { type, ref }: SourceRef, metric: string): Point[] =>
  snapshots
    .filter((item) => item.source === type && item.ref === ref && item.metric === metric)
    .map(({ date, value }) => ({ date, value }))
    .sort((a, b) => (a.date < b.date ? -1 : 1));

/** Последние `days` дней вместе с сегодняшним. */
export const lastDays = (points: readonly Point[], today: IsoDate, days: number): Point[] => {
  const from = addDays(today, 1 - days);
  return points.filter(({ date }) => date >= from && date <= today);
};

/** `date: null`: цифра из ответа источника, иначе из снимка за этот день. */
export type Current = { kind: 'value'; value: number; date: IsoDate | null } | { kind: 'hidden' } | { kind: 'none' };

/** Самое свежее из ответа на этом устройстве и снимков, пришедших с других. */
export function currentOf(
  state: SourceState | undefined,
  fetchedOn: IsoDate | null,
  points: readonly Point[],
  metric: string,
): Current {
  const last = points.at(-1);
  if (state && fetchedOn && !(last && last.date > fetchedOn)) {
    if (state.hidden.includes(metric)) return { kind: 'hidden' };
    const value = state.values[metric];
    if (value !== undefined) return { kind: 'value', value, date: null };
  }
  return last ? { kind: 'value', value: last.value, date: last.date } : { kind: 'none' };
}

/** Изменение от первого до последнего известного дня. `null`: сравнивать не с чем. */
export function changeOf(points: readonly Point[]): { by: number; since: IsoDate } | null {
  const [first, last] = [points[0], points.at(-1)];
  return first && last && first !== last ? { by: last.value - first.value, since: first.date } : null;
}

export const dayNumber = (date: IsoDate): number => Date.parse(`${date}T00:00:00Z`) / 86_400_000;

/** Куски без пропущенных дней. Пропуск это не ноль: линия там разорвана. */
export function runsOf(points: readonly Point[]): Point[][] {
  const runs: Point[][] = [];
  for (const point of points) {
    const run = runs.at(-1);
    const previous = run?.at(-1);
    if (run && previous && addDays(previous.date, 1) === point.date) run.push(point);
    else runs.push([point]);
  }
  return runs;
}

export interface Scale {
  min: number;
  max: number;
  ticks: number[];
}

/** Ровные деления вокруг данных. Все показатели целые и неотрицательные. */
export function scaleOf(values: readonly number[]): Scale {
  let min = Math.min(...values);
  let max = Math.max(...values);
  if (min === max) {
    min = Math.max(0, min - 1);
    max += 1;
  }
  const rough = (max - min) / 3;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = Math.max(1, ([1, 2, 5, 10].find((factor) => factor * power >= rough) ?? 10) * power);
  const from = Math.floor(min / step) * step;
  const to = Math.ceil(max / step) * step;
  const ticks = Array.from({ length: Math.round((to - from) / step) + 1 }, (_, index) => from + index * step);
  return { min: from, max: to, ticks };
}
