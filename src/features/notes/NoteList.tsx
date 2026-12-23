import { CloudOff, Pin, Trash2 } from 'lucide-react';
import { useDeferredValue, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { Link, useLocation } from 'react-router';
import type { Folder, Note } from '@/data';
import { Card, EmptyState, IconButton, Input } from '@/design';
import { cx } from '@/lib/cx';
import { useIsPhone } from '@/lib/useMediaQuery';
import { useToday } from '@/lib/useNow';
import { ConfirmDialog } from './dialogs';
import { attempt, emptyTrash, folderOf } from './model/actions';
import { unsaved } from './model/unsaved';
import {
  byRecent,
  matches,
  noteDate,
  notePath,
  notePreview,
  noteTitle,
  placeTitle,
  plural,
  searchWords,
  type Place,
} from './model/view';
import styles from './NoteList.module.css';

export function NoteList({
  folders,
  notes,
  place,
  openId,
  search,
  onSearch,
  className,
}: {
  folders: readonly Folder[];
  notes: readonly Note[];
  place: Place;
  openId: string | null;
  search: string;
  onSearch: (text: string) => void;
  className?: string;
}) {
  const isPhone = useIsPhone();
  // Вчерашние записи после полуночи показывают дату вместо времени.
  useToday();
  const failed = useSyncExternalStore(unsaved.subscribe, unsaved.readFailed);
  const list = useRef<HTMLDivElement>(null);
  const { state, key } = useLocation() as { state: { focusList?: boolean } | null; key: string };
  const focusList = state?.focusList === true;
  // Записи, с которой работали, больше нет: клавиатура продолжает со списка, а не с начала страницы.
  useEffect(() => {
    if (focusList) list.current?.focus({ preventScroll: true });
  }, [focusList, key]);
  const [confirming, setConfirming] = useState(false);
  const words = searchWords(useDeferredValue(search));
  const inTrash = place === 'trash';

  // Поиск идёт по всем папкам, в корзине только по корзине.
  const shown = notes
    .filter((note) => (note.trashedAt !== null) === inTrash)
    .filter((note) => (words.length > 0 ? matches(note, words) : inTrash || place === 'all' || note.folderId === place))
    .sort(byRecent);
  const trashed = inTrash ? notes.filter((note) => note.trashedAt !== null).length : 0;

  const pinned = words.length === 0 && !inTrash ? shown.filter((note) => note.pinned) : [];
  const rest = pinned.length > 0 ? shown.filter((note) => !note.pinned) : shown;

  const items = (list: readonly Note[]) => (
    <ul className={styles.list}>
      {list.map((note) => {
        const folder = words.length > 0 || place === 'all' ? folderOf(note, folders)?.name : undefined;
        const preview = notePreview(note, words);
        return (
          <li key={note.id}>
            <Link
              to={notePath(note.id, place)}
              aria-current={note.id === openId ? 'true' : undefined}
              className={cx(styles.item, note.color && styles.colored, note.id === openId && styles.current)}
              style={note.color ? ({ '--note': `var(--swatch-${note.color})` } as CSSProperties) : undefined}
            >
              <span className={styles.title}>
                <span>{noteTitle(note)}</span>
                {note.pinned && <Pin size={14} role="img" aria-label="Закреплена" />}
              </span>
              {preview && <span className={styles.preview}>{preview}</span>}
              <span className={styles.meta}>{[noteDate(note.updatedAt), folder].filter(Boolean).join(' · ')}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );

  return (
    <Card
      caption={words.length > 0 ? `Найдено: ${shown.length}` : isPhone ? undefined : placeTitle(place, folders)}
      action={
        trashed > 0 && <IconButton size="sm" icon={Trash2} label="Очистить корзину" onClick={() => setConfirming(true)} />
      }
      className={className}
      bodyClassName={styles.body}
    >
      <Input
        label="Поиск по записям"
        hideLabel
        type="search"
        placeholder="Поиск"
        value={search}
        onChange={(event) => onSearch(event.target.value)}
      />
      {failed.length > 0 && (
        <div role="status" className={styles.failed}>
          <CloudOff size={17} aria-hidden />
          <div>
            <p>Не сохранено, повторяю попытку. Не закрывай окно.</p>
            <ul>
              {failed.map(({ id, title }) => (
                <li key={id}>
                  <Link to={notePath(id, place)}>{title.trim() || 'Без названия'}</Link>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
      <div ref={list} tabIndex={-1} role="group" aria-label="Список записей" className={styles.scroll}>
        {pinned.length > 0 && <p className={styles.group}>Закреплённые</p>}
        {pinned.length > 0 && items(pinned)}
        {pinned.length > 0 && rest.length > 0 && <p className={styles.group}>Остальные</p>}
        {rest.length > 0 && items(rest)}
        {shown.length === 0 && <NothingHere searching={words.length > 0} place={place} />}
      </div>
      {confirming && (
        <ConfirmDialog
          title="Очистить корзину?"
          confirm="Удалить навсегда"
          onClose={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false);
            void attempt(emptyTrash);
          }}
        >
          {`${plural(trashed, 'запись удалится', 'записи удалятся', 'записей удалится')} навсегда на всех устройствах. Вернуть их будет нельзя.`}
        </ConfirmDialog>
      )}
    </Card>
  );
}

function NothingHere({ searching, place }: { searching: boolean; place: Place }) {
  if (searching) return <EmptyState title="Ничего не нашлось" text="Поиск смотрит названия и текст во всех папках." />;
  if (place === 'trash') return <EmptyState title="Корзина пуста" text="Удалённые записи лежат здесь, пока не удалишь их навсегда." />;
  if (place === 'all') return <EmptyState title="Записей пока нет" text="Нажми «Новая запись» и начни писать, сохранится само." />;
  return <EmptyState title="В папке пусто" text="Новая запись появится здесь." />;
}
