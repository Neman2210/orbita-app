import { Ellipsis, FolderInput, FolderPlus, Folder as FolderIcon, NotebookPen, Pencil, Trash2, type LucideIcon } from 'lucide-react';
import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { repos, type Folder, type Note } from '@/data';
import { Card, IconButton, Menu, showToast } from '@/design';
import { cx } from '@/lib/cx';
import { ConfirmDialog, FolderNameDialog, MoveDialog } from './dialogs';
import { attempt, deleteFolder, moveFolder, undoDeleteFolder, type RemovedFolder } from './model/actions';
import { folderRows, moveTargets, subtreeIds, type FolderRow } from './model/folders';
import { placePath, placeTitles, plural, type Place } from './model/view';
import styles from './FolderPane.module.css';

type Task = { kind: 'create'; parent: Folder | null } | { kind: 'rename' | 'move' | 'delete'; folder: Folder };

export function FolderPane({
  folders,
  notes,
  place,
  onOpen,
  className,
}: {
  folders: readonly Folder[];
  /** Все записи вместе с корзиной: по ним считаются количества. */
  notes: readonly Note[];
  /** `null`: ничего не выбрано, на телефоне список папок это отдельный экран. */
  place: Place | null;
  onOpen: () => void;
  className?: string;
}) {
  const [task, setTask] = useState<Task | null>(null);
  const navigate = useNavigate();
  const close = () => setTask(null);
  const list = useRef<HTMLElement>(null);

  const live = notes.filter((note) => note.trashedAt === null);
  const counts = new Map<string, number>();
  for (const { folderId } of live) if (folderId) counts.set(folderId, (counts.get(folderId) ?? 0) + 1);

  const row = (target: Place, title: string, count: number, icon: LucideIcon) => (
    <PlaceLink target={target} title={title} count={count} icon={icon} current={place === target} onOpen={onOpen} />
  );

  const item = ({ folder, depth }: FolderRow) => (
    // Список плоский, уровень слышен диктору из aria-level.
    <li key={folder.id} aria-level={depth + 1}>
      <div className={styles.row} style={{ paddingInlineStart: `${Math.min(depth, 6) * 14}px` }}>
        {row(folder.id, folder.name, counts.get(folder.id) ?? 0, FolderIcon)}
        <Menu
          label={`Действия с папкой «${folder.name}»`}
          items={[
            { label: 'Переименовать', icon: Pencil, onSelect: () => setTask({ kind: 'rename', folder }) },
            { label: 'Новая папка внутри', icon: FolderPlus, onSelect: () => setTask({ kind: 'create', parent: folder }) },
            { label: 'Переместить', icon: FolderInput, onSelect: () => setTask({ kind: 'move', folder }) },
            { label: 'Удалить', icon: Trash2, danger: true, onSelect: () => setTask({ kind: 'delete', folder }) },
          ]}
          trigger={(props) => <IconButton icon={Ellipsis} label={`Действия: ${folder.name}`} {...props} />}
        />
      </div>
    </li>
  );

  async function remove(folder: Folder) {
    close();
    let removed: RemovedFolder | undefined;
    const done = await attempt(async () => {
      removed = await deleteFolder(folder.id);
    });
    if (!done || !removed) return;
    const { folderIds, noteIds } = removed;
    // Кнопки удалённой папки больше нет: клавиатура продолжает со списка.
    list.current?.focus({ preventScroll: true });
    if (place !== null && folderIds.includes(place)) void navigate(placePath('all'));
    showToast({
      text: `Папка «${folder.name}» удалена.${noteIds.length > 0 ? ' Записи лежат в корзине.' : ''}`,
      action: { label: 'Вернуть', onSelect: () => void attempt(() => undoDeleteFolder({ folderIds, noteIds })) },
    });
  }

  return (
    <Card
      caption="Папки"
      action={
        <IconButton size="sm" icon={FolderPlus} label="Новая папка" onClick={() => setTask({ kind: 'create', parent: null })} />
      }
      className={className}
    >
      <nav ref={list} tabIndex={-1} aria-label="Папки заметок" className={styles.scroll}>
        {row('all', placeTitles.all, live.length, NotebookPen)}
        {folders.length > 0 && <ul>{folderRows(folders).map(item)}</ul>}
        {row('trash', placeTitles.trash, notes.length - live.length, Trash2)}
      </nav>

      {task?.kind === 'create' && (
        <FolderNameDialog
          title={task.parent ? `Папка внутри «${task.parent.name}»` : 'Новая папка'}
          submit="Создать"
          onClose={close}
          onSubmit={(name) => {
            close();
            void attempt(async () => {
              const folder = await repos.folders.create({ name, parentId: task.parent?.id ?? null });
              // На телефоне остаёмся в списке папок: новая папка видна на своём месте.
              if (place !== null) void navigate(placePath(folder.id));
            });
          }}
        />
      )}
      {task?.kind === 'rename' && (
        <FolderNameDialog
          title="Переименовать папку"
          initial={task.folder.name}
          submit="Сохранить"
          onClose={close}
          onSubmit={(name) => {
            close();
            void attempt(() => repos.folders.update(task.folder.id, { name }));
          }}
        />
      )}
      {task?.kind === 'move' && (
        <MoveDialog
          title={`Куда переместить «${task.folder.name}»`}
          folders={moveTargets(folders, task.folder.id)}
          current={task.folder.parentId}
          rootLabel="На верхний уровень"
          onClose={close}
          onMove={(parentId) => {
            close();
            if (parentId !== task.folder.parentId) void attempt(() => moveFolder(task.folder.id, parentId));
          }}
        />
      )}
      {task?.kind === 'delete' && (
        <ConfirmDialog
          title={`Удалить папку «${task.folder.name}»?`}
          confirm="Удалить"
          onClose={close}
          onConfirm={() => void remove(task.folder)}
        >
          {deleteText(task.folder, folders, live)}
        </ConfirmDialog>
      )}
    </Card>
  );
}

/** Что именно случится с содержимым: до нажатия, а не после. */
function deleteText(folder: Folder, folders: readonly Folder[], live: readonly Note[]): string {
  const ids = new Set(subtreeIds(folders, folder.id));
  const inside = live.filter((note) => note.folderId !== null && ids.has(note.folderId)).length;
  const nested = ids.size - 1;
  return [
    nested > 0 && `Вместе с ней удалится всё вложенное: ${plural(nested, 'папка', 'папки', 'папок')}.`,
    inside > 0
      ? `Записи не пропадут: ${plural(inside, 'запись переедет', 'записи переедут', 'записей переедет')} в корзину, оттуда их можно вернуть.`
      : 'Записей в ней нет.',
  ]
    .filter(Boolean)
    .join(' ');
}

function PlaceLink({
  target,
  title,
  count,
  icon: Icon,
  current,
  onOpen,
}: {
  target: Place;
  title: string;
  count: number;
  icon: LucideIcon;
  current: boolean;
  onOpen: () => void;
}) {
  return (
    <Link
      to={placePath(target)}
      aria-current={current ? 'true' : undefined}
      onClick={onOpen}
      className={cx(styles.link, current && styles.current)}
    >
      <Icon size={17} aria-hidden />
      <span className={styles.name}>{title}</span>
      <span className={styles.count}>
        {count}
        <span className="visually-hidden"> {plural(count, 'запись', 'записи', 'записей').split(' ')[1]}</span>
      </span>
    </Link>
  );
}
