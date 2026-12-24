import { ChartNoAxesColumn, Plus, RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { repos, useLive, useSetting, type Project } from '@/data';
import { Button, Card, Dialog, EmptyState, PageHeader, SegmentedControl, showToast } from '@/design';
import { cx } from '@/lib/cx';
import { useToday } from '@/lib/useNow';
import { cacheSetting, periodSetting, type Period } from './cache';
import { plural } from './format';
import { KeyForm } from './KeyForm';
import { useKeyPresence } from './keys';
import { ProjectCard } from './ProjectCard';
import { ProjectDialog } from './ProjectDialog';
import { attempt, listProjects, removeProject } from './projects';
import styles from './ProjectsPage.module.css';
import { refresh, useBusy } from './refresh';
import { adapters, type Adapter } from './sources';

type Opened = { kind: 'edit'; project: Project | null } | { kind: 'remove'; project: Project } | { kind: 'key'; adapter: Adapter };

const periodOptions: { value: Period; label: string }[] = [
  { value: '7', label: 'Неделя' },
  { value: '30', label: 'Месяц' },
  { value: '90', label: '3 месяца' },
  { value: '365', label: 'Год' },
];

const refreshQuietly = () => void refresh('auto').catch(() => undefined);

async function refreshNow() {
  const asked = await attempt(() => refresh('manual'));
  if (asked === 0) showToast({ text: 'Свежее пока не спросить: обновлять можно раз в минуту, а после лимита позже' });
}

export default function ProjectsPage() {
  const today = useToday();
  const projects = useLive(listProjects, []);
  const [cache] = useSetting(cacheSetting);
  const [period, setPeriod] = useSetting(periodSetting);
  const busy = useBusy();
  const [opened, setOpened] = useState<Opened | null>(null);
  const close = () => setOpened(null);

  const hasKey = useKeyPresence();
  const list = useRef<HTMLDivElement>(null);
  const removed = useRef<{ id: string; index: number } | null>(null);

  useEffect(refreshQuietly, []);

  // Кнопка, открывшая окно, исчезла вместе с проектом: фокус переходит к соседнему.
  useEffect(() => {
    const gone = removed.current;
    if (!gone || opened || !projects || projects.some(({ id }) => id === gone.id)) return;
    removed.current = null;
    const menus = list.current?.querySelectorAll<HTMLElement>('article [aria-haspopup="menu"]') ?? [];
    (menus[Math.min(gone.index, menus.length - 1)] ?? list.current?.querySelector('button'))?.focus();
  }, [projects, opened]);

  const crowded = adapters.flatMap((adapter) => {
    const refs = new Set(projects?.flatMap(({ sources }) => sources.filter(({ type }) => type === adapter.id).map(({ ref }) => ref)));
    return adapter.perHour && hasKey[adapter.id] === false && refs.size > adapter.perHour ? [{ adapter, count: refs.size }] : [];
  });

  const hasSources = projects?.some(({ sources }) => sources.length > 0) ?? false;
  const add = () => setOpened({ kind: 'edit', project: null });

  return (
    <>
      <PageHeader
        title="Проекты"
        text="Цифры GitHub и YouTube по каждому проекту."
        actions={
          projects &&
          projects.length > 0 && (
            <>
              {hasSources && (
                <Button
                  icon={RefreshCw}
                  className={cx(busy.size > 0 && styles.busy)}
                  disabled={busy.size > 0}
                  onClick={() => void refreshNow()}
                >
                  Обновить
                </Button>
              )}
              <Button variant="primary" icon={Plus} onClick={add}>
                Проект
              </Button>
            </>
          )
        }
      />
      <div ref={list} className={styles.page}>
        {projects?.length === 0 && (
          <Card tone="tinted" className={styles.empty}>
            <EmptyState
              icon={ChartNoAxesColumn}
              title="Проектов пока нет"
              text="Создай проект и вставь ссылку на репозиторий GitHub или канал YouTube. Цифры каждого дня сложатся в график."
              action={
                <Button variant="primary" icon={Plus} onClick={add}>
                  Создать проект
                </Button>
              }
            />
          </Card>
        )}
        {hasSources && period && (
          <SegmentedControl label="Период графиков" options={periodOptions} value={period} onChange={(next) => void setPeriod(next)} className={styles.period} />
        )}
        {crowded.map(({ adapter, count }) => (
          <Card key={adapter.id}>
            <div className={styles.crowded}>
              <p>
                <strong>Без ключа {adapter.title} успевает обновить около {adapter.perHour} источников в час, а у тебя их {count}.</strong>{' '}
                Остальные обновятся по очереди в следующие часы. С ключом хватит на все.
              </p>
              <Button onClick={() => setOpened({ kind: 'key', adapter })}>Ввести ключ</Button>
            </div>
          </Card>
        ))}
        {cache &&
          period &&
          projects?.map((project, index) => (
            <ProjectCard
              key={project.id}
              project={project}
              isFirst={index === 0}
              isLast={index === projects.length - 1}
              cache={cache}
              days={Number(period)}
              today={today}
              onEdit={() => setOpened({ kind: 'edit', project })}
              onRemove={() => setOpened({ kind: 'remove', project })}
              onKey={(adapter) => setOpened({ kind: 'key', adapter })}
            />
          ))}
      </div>
      {opened?.kind === 'edit' && <ProjectDialog project={opened.project} onClose={close} onSaved={refreshQuietly} />}
      {opened?.kind === 'remove' && <RemoveDialog
          project={opened.project}
          onClose={close}
          onRemoved={() => {
            removed.current = { id: opened.project.id, index: projects?.findIndex(({ id }) => id === opened.project.id) ?? 0 };
          }}
        />}
      {opened?.kind === 'key' && (
        <Dialog open onClose={close} title={`Ключ ${opened.adapter.title}`}>
          <KeyForm adapter={opened.adapter} onSaved={close} />
        </Dialog>
      )}
    </>
  );
}

function RemoveDialog({ project, onClose, onRemoved }: { project: Project; onClose: () => void; onRemoved: () => void }) {
  const [isRemoving, setRemoving] = useState(false);
  const days = useLive(async () => {
    const snapshots = await repos.metricSnapshots.list({ where: { field: 'projectId', equals: project.id } });
    return new Set(snapshots.map(({ date }) => date)).size;
  }, [project.id]);

  const remove = async () => {
    setRemoving(true);
    const undo = await attempt(() => removeProject(project.id));
    setRemoving(false);
    if (!undo) return;
    onRemoved();
    onClose();
    showToast({ text: `Удалено: ${project.title}`, action: { label: 'Вернуть', onSelect: () => void attempt(undo).then(refreshQuietly) } });
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title="Удалить проект?"
      footer={
        <>
          <Button onClick={onClose}>Отмена</Button>
          <Button variant="danger" disabled={isRemoving || days === undefined} onClick={() => void remove()}>
            Удалить
          </Button>
        </>
      }
    >
      <p className={styles.consequence}>
        «{project.title}» исчезнет на всех устройствах
        {days ? ` вместе с историей цифр за ${plural(days, 'день', 'дня', 'дней')}` : ''}. Репозиторий и канал останутся как есть.
        Сразу после удаления проект можно вернуть кнопкой внизу экрана.
      </p>
    </Dialog>
  );
}
