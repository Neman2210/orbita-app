import { Ban, Check, ChevronDown, CircleX, Clock, LoaderCircle, Radio, TriangleAlert, type LucideIcon } from 'lucide-react';
import { useId, useState } from 'react';
import { Link } from 'react-router';
import { Button, Card } from '@/design';
import { cx } from '@/lib/cx';
import { formatDateTime } from '@/lib/date';
import { useMediaQuery } from '@/lib/useMediaQuery';
import type { SourceRecord, StatusRow } from '../cache';
import { sourceNames, sources, type ContestConfig, type SourceName, type SourceStatus } from '../engine';
import type { SearchState } from '../search/search';
import { plural, shortError } from '../view';
import styles from './SourcesCard.module.css';

type Look = 'done' | 'partial' | 'failed' | 'running' | 'off' | 'waiting';
const icons: Record<Look, LucideIcon> = {
  done: Check, partial: TriangleAlert, failed: CircleX, running: LoaderCircle, off: Ban, waiting: Clock,
};

const events = (count: number) => plural(count, 'событие', 'события', 'событий');

function describe(
  record: SourceRecord | undefined,
  progress: SourceStatus | undefined,
  { searched, off }: { searched: boolean; off: boolean },
): { look: Look; text: string; error?: string } {
  if (off) return { look: 'off', text: 'Выключен' };
  if (progress?.state === 'running') {
    return { look: 'running', text: progress.pages ? `Ищем, ${plural(progress.pages, 'страница', 'страницы', 'страниц')}` : 'Ищем' };
  }
  if (progress?.state === 'cancelled') return { look: 'waiting', text: 'Отменён' };
  if (progress) {
    const { state, found, error } = progress;
    return { look: state, text: state === 'failed' ? 'Не ответил' : events(found), error };
  }
  if (searched) return { look: 'running', text: 'Ищем' };
  if (!record) return { look: 'waiting', text: 'Ещё не опрашивали' };
  const { state, found, error, okAt } = record;
  if (state !== 'failed') return { look: state, text: events(found), error };
  return {
    look: 'failed',
    text: okAt && found ? `Не ответил, показываем находки от ${formatDateTime(okAt)}` : 'Не ответил',
    error,
  };
}

/** Состояние каждого источника. В узком окне свёрнуто до одной строки. */
export function SourcesCard({
  config,
  status,
  search,
  canRetry,
  onRetry,
}: {
  config: ContestConfig;
  status: StatusRow | null;
  search: SearchState;
  canRetry: boolean;
  onRetry: (names: SourceName[]) => void;
}) {
  const listId = useId();
  const narrow = useMediaQuery('(max-width: 1199px)');
  const [opened, setOpened] = useState(false);
  const isOpen = !narrow || opened;

  const enabled = sourceNames.filter((name) => !config.disabledSources.includes(name));
  const failed = enabled.filter((name) => status?.sources[name]?.state === 'failed');
  const answered = enabled.filter((name) => ['done', 'partial'].includes(status?.sources[name]?.state ?? ''));

  return (
    <Card
      icon={Radio}
      caption="Источники"
      className={styles.card}
      action={
        narrow ? (
          <Button size="sm" variant="ghost" aria-expanded={opened} aria-controls={listId} onClick={() => setOpened(!opened)}>
            {status ? `Ответили ${answered.length} из ${enabled.length}` : 'Показать'}
            <ChevronDown size={14} className={cx(opened && styles.up)} aria-hidden />
          </Button>
        ) : (
          status && (
            <span className={styles.total}>
              {answered.length} из {enabled.length}
            </span>
          )
        )
      }
    >
      <ul id={listId} hidden={!isOpen} className={styles.list}>
        {sourceNames.map((name) => {
          const { look, text, error } = describe(status?.sources[name], search.progress[name], {
            searched: search.names.includes(name),
            off: config.disabledSources.includes(name),
          });
          const Icon = icons[look];
          return (
            <li key={name} data-source={name} data-state={look} className={styles[look]}>
              <Icon size={16} strokeWidth={2.2} aria-hidden />
              <div>
                <p className={styles.line}>
                  <strong>{sources[name].title}</strong>
                  <span>{text}</span>
                </p>
                {error && <p className={styles.error}>{shortError(error)}</p>}
              </div>
            </li>
          );
        })}
      </ul>
      {isOpen && (
        <div className={styles.actions}>
          {failed.length > 0 && canRetry && (
            <Button size="sm" disabled={search.running} onClick={() => onRetry(failed)}>
              Повторить не ответившие
            </Button>
          )}
          <Link to="/settings" className={styles.link}>
            Настроить источники
          </Link>
        </div>
      )}
    </Card>
  );
}
