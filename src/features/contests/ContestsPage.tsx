import { CircleSlash, RefreshCw, SearchX, Trophy, WifiOff, X, type LucideIcon } from 'lucide-react';
import { useDeferredValue, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { contestCache, updateSetting, useSetting } from '@/data';
import { Button, Card, EmptyState, PageHeader, ProgressBar } from '@/design';
import { formatDateTime } from '@/lib/date';
import { getPlatform } from '@/platform';
import { statusCache } from './cache';
import styles from './ContestsPage.module.css';
import { sourceNames, sources, type SourceName } from './engine';
import { ContestList } from './page/ContestList';
import { FilterBar } from './page/FilterBar';
import { NoteDialog } from './page/NoteDialog';
import { Notice } from './page/Notice';
import { SourcesCard } from './page/SourcesCard';
import { cancelSearch, refreshList, searchIfStale, startSearch, useSearch } from './search/search';
import { defaultFilters, filtersSetting, listKey, searchKey, useConfig, type Filters } from './settings';
import { useAlmatyDay, useContests } from './useContests';
import { filterContests, groupAnchor, groupContests, isFiltered, plural, type Contest } from './view';

const subscribeOnline = (listener: () => void) => {
  window.addEventListener('online', listener);
  window.addEventListener('offline', listener);
  return () => {
    window.removeEventListener('online', listener);
    window.removeEventListener('offline', listener);
  };
};
const useOnline = () => useSyncExternalStore(subscribeOnline, () => navigator.onLine);

const nothing: Record<Filters['show'], [title: string, text: string]> = {
  all: ['Открытых конкурсов нет', 'Все найденные уже закрылись. Обнови список позже.'],
  new: ['Новых пока нет', 'Здесь будет найденное за последние три дня.'],
  week: ['Ближайшая неделя свободна', 'Сроков в ближайшие 7 дней нет.'],
  saved: ['Сохранённых пока нет', 'Нажми «Сохранить» у конкурса: срок появится в «Сегодня» и «Неделе».'],
  applied: ['Поданных заявок пока нет', 'Отметь конкурс кнопкой «Подал заявку», и он останется здесь.'],
  hidden: ['Скрытых нет', 'Кнопка с перечёркнутым глазом убирает конкурс из списка сюда.'],
};

const titlesOf = (names: readonly SourceName[]) => names.map((name) => sources[name].title).join(', ');

export default function ContestsPage() {
  const { http } = getPlatform();
  const today = useAlmatyDay();
  const online = useOnline();
  const search = useSearch();
  const config = useConfig();
  const data = useContests();
  const statusRow = contestCache.useEntry(statusCache.key);
  const status = useMemo(() => statusCache.parse(statusRow), [statusRow]);
  const [stored] = useSetting(filtersSetting);
  const filters = stored ?? defaultFilters;
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [noted, setNoted] = useState<Contest | null>(null);

  useEffect(() => {
    searchIfStale().catch((error: unknown) => console.error('Конкурсы не обновились', error));
  }, []);

  // Наступил новый день или сменились настройки. Сеть для этого не нужна.
  const key = config && listKey(config);
  useEffect(() => {
    if (key) refreshList().catch((error: unknown) => console.error('Список конкурсов не пересобран', error));
  }, [key, today]);

  const contests = data?.contests;
  const { groups, found } = useMemo(() => {
    const matching = filterContests(contests ?? [], filters, deferredQuery);
    return { groups: groupContests(matching, filters), found: matching.length };
  }, [contests, filters, deferredQuery]);
  const types = useMemo(() => {
    const counts = new Map<string, number>();
    for (const { event } of contests ?? []) if (event.type) counts.set(event.type, (counts.get(event.type) ?? 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1]).map(([type]) => type);
  }, [contests]);

  const ready = data !== undefined && config !== undefined && stored !== undefined && statusRow !== undefined;
  if (!ready) return <PageHeader title="Конкурсы" />;

  const { list } = data;
  const outdated = status !== null && status.key !== searchKey(config);
  const enabled = sourceNames.filter((name) => !config.disabledSources.includes(name));
  const failed = enabled.filter((name) => status?.sources[name]?.state === 'failed');
  const unasked = status ? enabled.filter((name) => !status.sources[name]) : [];
  const change = (part: Partial<Filters>) => void updateSetting(filtersSetting, (current) => ({ ...current, ...part }));
  const count = (mark: 'saved' | 'applied') => data.contests.filter((contest) => contest.mark?.status === mark).length;
  const settled = Object.values(search.progress).filter(({ state }) => state !== 'running').length;
  const hasList = list !== null || data.contests.length > 0;
  const inFiltered = isFiltered(filters, deferredQuery);
  const updated = status?.updatedAt
    ? `Обновлено ${formatDateTime(status.updatedAt)}`
    : 'Хакатоны, олимпиады и соревнования из разных источников в одном списке.';

  const retry = (
    <Button size="sm" onClick={() => void startSearch(failed)}>
      Повторить
    </Button>
  );
  function notice(): ReactNode {
    const { problem } = search;
    if (!http.available) {
      return hasList && (
        <Notice tone="info" title="Поиск здесь недоступен">
          Искать по сайтам может приложение для ПК. Показано сохранённое на этом устройстве.
        </Notice>
      );
    }
    if (!online || problem?.kind === 'offline') {
      return hasList && (
        <Notice tone="offline" title="Нет сети">
          Показаны сохранённые находки. Отметки работают как обычно.
        </Notice>
      );
    }
    if (problem?.kind === 'crashed') {
      return (
        <Notice tone="warning" title="Поиск не удался">
          Причина: {problem.message}. Прежний список на месте.
        </Notice>
      );
    }
    if (problem?.kind === 'cancelled') {
      return hasList && (
        <Notice tone="info" title="Поиск отменён">
          Ответы, которые успели прийти, уже в списке.
        </Notice>
      );
    }
    if (failed.length > 0) {
      const title = failed.length === enabled.length ? 'Ни один источник не ответил' : 'Часть источников не ответила';
      const hasOld = failed.some((name) => status?.sources[name]?.okAt);
      return hasList && (
        <Notice tone="warning" title={title} action={retry}>
          {titlesOf(failed)}.{hasOld && ' Их прошлые находки остались в списке.'}
        </Notice>
      );
    }
    if (unasked.length > 0 && hasList) {
      return (
        <Notice
          tone="info"
          title="Есть источники, которых ещё не спрашивали"
          action={
            <Button size="sm" onClick={() => void startSearch(unasked)}>
              Спросить
            </Button>
          }
        >
          {titlesOf(unasked)}.
        </Notice>
      );
    }
    return outdated && (
      <Notice tone="info" title="Настройки поиска изменились">
        Нажми «Обновить», чтобы найти конкурсы с новыми настройками.
      </Notice>
    );
  }

  const showEmpty = (icon: LucideIcon, title: string, text: string, action?: ReactNode) => (
    <Card tone="tinted" className={styles.empty}>
      <EmptyState icon={icon} title={title} text={text} action={action} />
    </Card>
  );
  const again = <Button onClick={() => void startSearch()}>Начать поиск</Button>;

  function emptyList() {
    if (hasList || ['saved', 'applied', 'hidden'].includes(filters.show)) {
      const [title, text] = nothing[filters.show];
      return inFiltered
        ? showEmpty(
            SearchX,
            'Ничего не подошло',
            'Убери часть фильтров или измени слова поиска.',
            <Button
              onClick={() => {
                setQuery('');
                change({ geo: 'any', type: '', who: 'any' });
              }}
            >
              Сбросить фильтры
            </Button>,
          )
        : showEmpty(Trophy, title, text);
    }
    if (search.running) {
      return showEmpty(Trophy, 'Ищем конкурсы', 'Обходим источники, обычно это меньше минуты. Можно уйти в другой раздел.');
    }
    if (!http.available) {
      return showEmpty(
        Trophy,
        'Поиск работает в приложении для ПК',
        'Здесь сайты конкурсов недоступны. Сохранённые конкурсы появятся после синхронизации.',
      );
    }
    if (!online || search.problem?.kind === 'offline') {
      return showEmpty(WifiOff, 'Нет сети', 'Поиск ещё не проводился. Подключись к интернету и начни его.', again);
    }
    if (!enabled.length) return showEmpty(CircleSlash, 'Все источники выключены', 'Включи хотя бы один в настройках.');
    if (search.problem?.kind === 'cancelled') return showEmpty(CircleSlash, 'Поиск отменён', 'Пока ничего не найдено.', again);
    if (failed.length) return showEmpty(CircleSlash, 'Источники не ответили', 'Причины видны в списке источников.', again);
    return showEmpty(Trophy, 'Список пока пуст', 'Начни поиск, чтобы собрать конкурсы.', again);
  }

  return (
    <>
      <PageHeader
        title="Конкурсы"
        text={updated}
        actions={
          http.available &&
          (search.running ? (
            <Button icon={X} disabled={search.cancelling} onClick={cancelSearch}>
              {search.cancelling ? 'Останавливаем' : 'Отменить'}
            </Button>
          ) : (
            <Button variant="primary" icon={RefreshCw} onClick={() => void startSearch()}>
              Обновить
            </Button>
          ))
        }
      />
      <div className={styles.layout}>
        <div className={styles.main}>
          <div role="status" className={styles.status}>
            {search.running ? (
              <Card bodyClassName={styles.progress}>
                <p>
                  Ищем: ответили {settled} из {search.names.length || enabled.length}
                </p>
                <ProgressBar label="Ход поиска" value={settled / (search.names.length || 1)} />
              </Card>
            ) : (
              notice()
            )}
          </div>
          <FilterBar
            filters={filters}
            query={query}
            types={types}
            counts={{ saved: count('saved'), applied: count('applied') }}
            onChange={change}
            onQuery={setQuery}
          />
          {found > 0 && (
            <Card>
              <nav aria-label="Группы списка" className={styles.jump}>
                <span role="status" className={styles.found}>
                  {inFiltered || filters.show !== 'all' ? 'Подходит' : 'Открыто'}{' '}
                  {plural(found, 'конкурс', 'конкурса', 'конкурсов')}
                </span>
                {groups.length > 1 &&
                  groups.map(({ id, title, contests: { length } }) => (
                    <Button
                      key={id}
                      size="sm"
                      onClick={() => {
                        const group = document.getElementById(groupAnchor(id));
                        group?.scrollIntoView();
                        group?.focus({ preventScroll: true });
                      }}
                    >
                      {title} {length}
                    </Button>
                  ))}
              </nav>
            </Card>
          )}
          {found > 0 ? (
            <ContestList
              groups={groups}
              filterKey={JSON.stringify([filters, deferredQuery])}
              today={today}
              onNote={setNoted}
            />
          ) : (
            emptyList()
          )}
        </div>
        <div className={styles.aside}>
          <SourcesCard
            config={config}
            status={status}
            search={search}
            canRetry={http.available}
            onRetry={(names) => void startSearch(names)}
          />
        </div>
      </div>
      {noted && <NoteDialog contest={noted} onClose={() => setNoted(null)} />}
    </>
  );
}
