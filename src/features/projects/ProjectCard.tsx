import { ArrowDown, ArrowUp, Ellipsis, ExternalLink, Pencil, Trash2 } from 'lucide-react';
import { repos, useLive, type Project } from '@/data';
import { Card, IconButton, Menu } from '@/design';
import type { IsoDate } from '@/lib/date';
import type { SourcesCache } from './cache';
import { useKeyPresence } from './keys';
import { linkProps } from './openLink';
import { attempt, moveProject } from './projects';
import styles from './ProjectsPage.module.css';
import { useBusy } from './refresh';
import { SourcePanel } from './SourcePanel';
import { adapterOf, sourceKey, type Adapter } from './sources';
import { statusTitles, toneOf } from './view';

export function ProjectCard({
  project,
  isFirst,
  isLast,
  cache,
  days,
  today,
  onEdit,
  onRemove,
  onKey,
}: {
  project: Project;
  isFirst: boolean;
  isLast: boolean;
  cache: SourcesCache;
  days: number;
  today: IsoDate;
  onEdit: () => void;
  onRemove: () => void;
  onKey: (adapter: Adapter) => void;
}) {
  const { id, title, description, status, links, sources } = project;
  const snapshots = useLive(() => repos.metricSnapshots.list({ where: { field: 'projectId', equals: id } }), [id]);
  const keys = useKeyPresence();
  const busy = useBusy();

  return (
    <Card tone="tinted">
      <article className={styles.project} style={toneOf(project)} aria-label={title}>
        <header className={styles.head}>
          <span className={styles.mark} aria-hidden />
          <h2>{title}</h2>
          <span className={styles.status}>{statusTitles[status]}</span>
          <span className={styles.menu}>
            <Menu
              label={`Действия: ${title}`}
              items={[
                { label: 'Изменить', icon: Pencil, onSelect: onEdit },
                { label: 'Выше', icon: ArrowUp, disabled: isFirst, onSelect: () => void attempt(() => moveProject(id, -1)) },
                { label: 'Ниже', icon: ArrowDown, disabled: isLast, onSelect: () => void attempt(() => moveProject(id, 1)) },
                { label: 'Удалить', icon: Trash2, danger: true, onSelect: onRemove },
              ]}
              trigger={(props) => <IconButton icon={Ellipsis} label={`Действия с проектом: ${title}`} {...props} />}
            />
          </span>
        </header>
        {description && <p className={styles.description}>{description}</p>}
        {links.length > 0 && (
          <ul className={styles.links} aria-label="Ссылки">
            {links.map(({ title: name, url }) => (
              <li key={url}>
                <a {...linkProps(url)}>
                  <ExternalLink size={14} aria-hidden />
                  {name || new URL(url).hostname}
                </a>
              </li>
            ))}
          </ul>
        )}
        {sources.length === 0 && (
          <p className={styles.noSources}>Источников нет. Добавь репозиторий GitHub или канал YouTube через «Изменить».</p>
        )}
        {snapshots &&
          sources.map((source) => {
            const adapter = adapterOf(source.type);
            const key = sourceKey(source);
            if (!adapter) {
              return (
                <p key={key} className={styles.noSources}>
                  Источник «{source.ref}» добавлен в новой версии. Обнови приложение, чтобы видеть его цифры.
                </p>
              );
            }
            return (
              <SourcePanel
                key={key}
                adapter={adapter}
                source={source}
                state={cache.sources[key]}
                hasKey={keys[adapter.id]}
                isBusy={busy.has(key)}
                snapshots={snapshots}
                days={days}
                today={today}
                onKey={() => onKey(adapter)}
              />
            );
          })}
      </article>
    </Card>
  );
}
