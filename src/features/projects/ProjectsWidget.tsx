import { ArrowUpRight, ChartNoAxesColumn } from 'lucide-react';
import { useNavigate } from 'react-router';
import type { WidgetProps, WidgetSize } from '@/app/feature';
import { getSetting, repos, useLive, type MetricSnapshot, type Project } from '@/data';
import { Card, EmptyState, FitList, IconButton } from '@/design';
import { cx } from '@/lib/cx';
import { addDays, toIsoDate, type IsoDate } from '@/lib/date';
import { useToday } from '@/lib/useNow';
import { cacheSetting, type SourcesCache } from './cache';
import { errorWord, formatChange, formatShort } from './format';
import { changeOf, currentOf, lastDays, pointsOf } from './history';
import { Sparkline } from './LineChart';
import { listProjects } from './projects';
import styles from './ProjectsWidget.module.css';
import { adapterOf, sourceKey } from './sources';
import { toneOf } from './view';

const limits: Record<WidgetSize, number> = { S: 2, M: 5, L: 8, XL: 16 };

const shownDays = 30;

/**
 * Месяц для линии. Всю историю не читаем: за год у десятков проектов это десятки тысяч записей.
 * Старше берём только там, где иначе не было бы ни одной цифры.
 */
async function load(today: IsoDate) {
  const [projects, cache, recent] = await Promise.all([
    listProjects(),
    getSetting(cacheSetting),
    repos.metricSnapshots.list({ range: { field: 'date', from: addDays(today, 1 - shownDays), to: today } }),
  ]);
  const byProject = new Map<string, MetricSnapshot[]>();
  for (const snapshot of recent) {
    const own = byProject.get(snapshot.projectId);
    if (own) own.push(snapshot);
    else byProject.set(snapshot.projectId, [snapshot]);
  }
  for (const { id, status, sources } of projects) {
    const isKnown = sources.every(
      (source) =>
        cache.sources[sourceKey(source)]?.fetchedAt ||
        byProject.get(id)?.some(({ source: type, ref }) => type === source.type && ref === source.ref),
    );
    if (status === 'active' && !isKnown) {
      byProject.set(id, await repos.metricSnapshots.list({ where: { field: 'projectId', equals: id } }));
    }
  }
  return { projects, cache, byProject };
}

/** Главная цифра каждого источника и остальные за ней. Скрытое число подписчиков уступает место следующему показателю. */
function rowsOf(projects: readonly Project[], cache: SourcesCache, byProject: ReadonlyMap<string, MetricSnapshot[]>, today: IsoDate) {
  return projects
    .filter(({ status }) => status === 'active')
    .flatMap((project) =>
      project.sources.flatMap((source) => {
        const adapter = adapterOf(source.type);
        if (!adapter) return [];
        const key = sourceKey(source);
        const state = cache.sources[key];
        const own = byProject.get(project.id) ?? [];
        const fetchedOn = state?.fetchedAt ? toIsoDate(new Date(state.fetchedAt)) : null;
        const metrics = adapter.metrics.map((metric) => {
          const points = pointsOf(own, source, metric.id);
          return { metric, points, current: currentOf(state, fetchedOn, points, metric.id) };
        });
        const main = metrics.find(({ current }) => current.kind === 'value') ?? metrics[0];
        if (!main) return [];
        const value = main.current.kind === 'value' ? main.current.value : null;
        const points = lastDays(main.points, today, shownDays);
        const change = changeOf(lastDays(main.points, today, 8));
        const note = state?.error ? errorWord[state.error.kind] : change && change.by !== 0 ? `${formatChange(change.by, true)} за неделю` : '';
        const others = metrics.flatMap(({ metric, current }) => (metric !== main.metric && current.kind === 'value' ? [{ metric, value: current.value }] : []));
        return [{ id: `${project.id}:${key}`, project, adapter, metric: main.metric, value, others, points, note, isTrouble: Boolean(state?.error) }];
      }),
    );
}

export default function ProjectsWidget({ size }: WidgetProps) {
  const navigate = useNavigate();
  const today = useToday();
  const data = useLive(() => load(today), [today]);
  const rows = data && rowsOf(data.projects, data.cache, data.byProject, today);

  return (
    <Card
      icon={ChartNoAxesColumn}
      caption="Проекты"
      tone="tinted"
      bodyClassName={styles.body}
      action={
        // В маленьком виджете телефона рядом с кнопкой не помещается название.
        size !== 'S' && <IconButton size="sm" icon={ArrowUpRight} label="Открыть проекты" onClick={() => void navigate('/projects')} />
      }
    >
      {rows?.length === 0 && (
        <EmptyState
          compact
          title={data?.projects.length ? 'Цифр пока нет' : 'Проектов пока нет'}
          text={size !== 'S' && 'Добавь проект с репозиторием GitHub или каналом YouTube.'}
        />
      )}
      {rows && rows.length > 0 && (
        <FitList columns={size === 'XL' && rows.length > 6 ? 2 : 1} className={cx(styles.list, size === 'S' && styles.small)}>
          {rows.slice(0, limits[size]).map(({ id, project, adapter, metric, value, others, points, note, isTrouble }) => (
            <li key={id} style={toneOf(project)} data-trouble={isTrouble || undefined}>
              <span className={styles.what}>
                <span className={styles.title}>{project.title}</span>
                <span className={styles.metric}>
                  {/* Откуда цифры, видно по их подписям, поэтому изменение и ошибка важнее названия источника. */}
                  {size === 'S' ? metric.short : note ? <span className={cx(isTrouble && styles.trouble)}>{note}</span> : adapter.title}
                </span>
              </span>
              {size !== 'S' && (
                <span className={styles.spark}>
                  <Sparkline points={points} today={today} />
                </span>
              )}
              <span className={styles.cell}>
                <strong className={styles.value}>
                  {value === null ? (
                    <>
                      <span aria-hidden>–</span>
                      <span className="visually-hidden">нет данных</span>
                    </>
                  ) : (
                    formatShort(value)
                  )}
                </strong>
                {size !== 'S' && <span className={styles.name}>{metric.short}</span>}
              </span>
              {size !== 'S' &&
                others.map((other) => (
                  <span key={other.metric.id} className={cx(styles.cell, styles.other)}>
                    <strong className={styles.value}>{formatShort(other.value)}</strong>
                    <span className={styles.name}>{other.metric.short}</span>
                  </span>
                ))}
            </li>
          ))}
        </FitList>
      )}
    </Card>
  );
}
