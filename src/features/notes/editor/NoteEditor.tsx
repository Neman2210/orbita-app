import { Editor, getSchema, type Content } from '@tiptap/core';
import { EditorContent } from '@tiptap/react';
import { FolderInput, Palette, Pin, PinOff, Trash2 } from 'lucide-react';
import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { useNavigate } from 'react-router';
import { repos, type Folder, type Note } from '@/data';
import { Button, Card, IconButton, showToast } from '@/design';
import { cx } from '@/lib/cx';
import { formatDateTime } from '@/lib/date';
import { getPlatform } from '@/platform';
import { ConfirmDialog, MoveDialog } from '../dialogs';
import { attempt, folderOf, outdatedText, trashNote, untrashNote } from '../model/actions';
import { placePath, type Place } from '../model/view';
import { SwatchButton } from '../SwatchButton';
import { cleanPastedHtml, extensions, safeUrl } from './extensions';
import { showDoc } from './merge';
import { contentOf, NoteSession, parseDoc } from './session';
import { Toolbar } from './Toolbar';
import styles from './NoteEditor.module.css';

interface NoteEditorProps {
  id: string;
  /** Запись на момент открытия. `null`: новая, в базе её ещё нет. */
  initial: Note | null;
  /** Она же сейчас, с правками из других окон. */
  current: Note | null;
  place: Place;
  folders: readonly Folder[];
  /** Ссылка назад на телефоне. */
  back: ReactNode;
  onMoved: (id: string) => void;
}

const schema = getSchema(extensions);

function isReadable(note: Note | null): boolean {
  try {
    if (note) parseDoc(schema, note.content);
    return true;
  } catch {
    return false;
  }
}

export default function NoteEditor(props: NoteEditorProps) {
  const [readable] = useState(() => isReadable(props.initial));
  return readable ? <OpenNote {...props} /> : <UnknownFormat {...props} />;
}

function openLink(href: string | null): void {
  const url = safeUrl(href);
  if (!url) return;
  void getPlatform()
    .openTarget({ kind: 'url', url })
    .then((result) => {
      if (!result.ok) showToast({ tone: 'danger', text: result.message });
    });
}

/** Ссылку открывает Ctrl + щелчок, на телефоне касание. Обычный щелчок мышью ставит курсор. */
function onLinkClick(event: MouseEvent, editable: boolean): boolean {
  const link = event.target instanceof Element ? event.target.closest('a') : null;
  if (!link) return false;
  // Сам браузер по ссылкам записи не ходит: адрес сначала проверяется.
  event.preventDefault();
  const asked = event.ctrlKey || event.metaKey || event.button === 1 || matchMedia('(pointer: coarse)').matches;
  if (asked || !editable) openLink(link.getAttribute('href'));
  return false;
}

/**
 * Редактор и сессия создаются вместе и живут вместе: у них один объект схемы. `useEditor` здесь не годится:
 * если первая отрисовка затянулась, он молча создаёт второй редактор, и документы двух схем не сравнить.
 */
function openSession({ initial, id, place }: Pick<NoteEditorProps, 'initial' | 'id' | 'place'>) {
  const editor = new Editor({
    extensions,
    // Документ уже проверен схемой в `isReadable`.
    content: (initial?.content ?? null) as Content,
    editorProps: {
      attributes: { role: 'textbox', 'aria-multiline': 'true', 'aria-label': 'Текст записи' },
      transformPastedHTML: cleanPastedHtml,
      handleDOMEvents: {
        click: (view, event) => onLinkClick(event, view.editable),
        auxclick: (view, event) => onLinkClick(event, view.editable),
      },
    },
  });
  const session = new NoteSession({
    id,
    record: initial,
    text: { title: initial?.title ?? '', doc: editor.state.doc },
    folderId: place === 'all' || place === 'trash' ? null : place,
  });
  return { editor, session };
}

function OpenNote({ initial, id, current, place, folders, back, onMoved }: NoteEditorProps) {
  const navigate = useNavigate();
  const titleField = useRef<HTMLTextAreaElement>(null);
  const [dialog, setDialog] = useState<'move' | 'purge' | null>(null);

  const [{ editor, session }] = useState(() => openSession({ initial, id, place }));
  const { title, status, gone } = useSyncExternalStore(session.subscribe, session.read);

  const moved = useEffectEvent(onMoved);
  useEffect(() => {
    const onUpdate = () => session.change({ doc: editor.state.doc });
    // Окно прячут или закрывают: ждать задержки незачем.
    const onHide = () => void session.flush();
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') onHide();
    };
    const close = session.open({
      show: ({ doc }) => {
        editor.view.dispatch(showDoc(editor.state, doc).setMeta('addToHistory', false).setMeta('preventUpdate', true));
      },
      onMoved: (next) => moved(next),
    });
    editor.on('update', onUpdate);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onHide);
    return () => {
      editor.off('update', onUpdate);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onHide);
      close();
    };
  }, [editor, session]);

  // StrictMode снимает и тут же возвращает компонент: уничтожаем, только если он не вернулся.
  const destroying = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    clearTimeout(destroying.current);
    return () => {
      destroying.current = setTimeout(() => editor.destroy());
    };
  }, [editor]);

  useEffect(() => {
    if (current) session.receive(current);
  }, [current, session]);

  const locked = gone !== null;
  useEffect(() => {
    if (editor.isEditable === locked) editor.setEditable(!locked, false);
  }, [editor, locked]);

  useEffect(() => {
    if (!initial) titleField.current?.focus();
  }, [initial]);

  /** Действие с записью. Новая сначала попадает в базу. */
  const act = (action: (noteId: string) => Promise<unknown>) => attempt(async () => action(await session.ensure()));

  async function toTrash() {
    const blank = title.trim() === '' && contentOf(editor.state.doc) === null;
    if (blank && !current) {
      void navigate(placePath(place));
      return;
    }
    let noteId = id;
    const done = await act(async (saved) => {
      noteId = saved;
      await session.flush();
      await trashNote(saved);
    });
    if (!done) return;
    void navigate(placePath(place));
    showToast({
      text: 'Запись в корзине',
      action: { label: 'Вернуть', onSelect: () => void attempt(() => untrashNote(noteId)) },
    });
  }

  const color = current?.color ?? null;
  const pinned = current?.pinned ?? false;
  const folder = current ? folderOf(current, folders) : undefined;

  return (
    <div
      className={styles.shell}
      style={color ? ({ '--note': `var(--swatch-${color})` } as CSSProperties) : undefined}
      data-status={status}
    >
      <Card className={cx(styles.card, color && styles.colored)} bodyClassName={styles.body}>
        <div className={styles.head}>
          {back}
          <p className={cx(styles.info, status === 'failed' && styles.failed)}>
            {status === 'failed'
              ? 'Не сохранено, повторяю'
              : [folder?.name, current && formatDateTime(new Date(current.updatedAt))].filter(Boolean).join(' · ')}
          </p>
          {!locked && (
            <div className={styles.actions}>
              <IconButton
                icon={pinned ? PinOff : Pin}
                label={pinned ? 'Открепить' : 'Закрепить'}
                active={pinned}
                aria-pressed={undefined}
                onClick={() => void act((noteId) => repos.notes.update(noteId, { pinned: !pinned }))}
              />
              <SwatchButton
                icon={Palette}
                label="Цвет записи"
                value={color}
                onChange={(next) => void act((noteId) => repos.notes.update(noteId, { color: next }))}
              />
              <IconButton icon={FolderInput} label="Переместить в папку" onClick={() => setDialog('move')} />
              <IconButton icon={Trash2} label="В корзину" onClick={() => void toTrash()} />
            </div>
          )}
        </div>

        {locked && (
          <div className={styles.notice} role="status">
            <p>{gone === 'deleted' ? 'Эту запись удалили навсегда в другом месте.' : 'Запись в корзине, поэтому её нельзя править.'}</p>
            <Button size="sm" onClick={() => void attempt(() => untrashNote(id))}>
              Вернуть
            </Button>
            {gone === 'trashed' && (
              <Button size="sm" variant="danger" onClick={() => setDialog('purge')}>
                Удалить навсегда
              </Button>
            )}
          </div>
        )}

        <textarea
          ref={titleField}
          aria-label="Название записи"
          placeholder="Название"
          rows={1}
          maxLength={300}
          readOnly={locked}
          value={title}
          className={styles.title}
          onChange={(event) => session.change({ title: event.target.value.replace(/\s*\n\s*/g, ' ') })}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
            event.preventDefault();
            // Команда `focus` ждёт следующего кадра, и быстрая буква попала бы в название.
        editor.commands.setTextSelection(0);
        editor.view.focus();
          }}
        />
        <h2 className="visually-hidden">Текст записи</h2>
        {!locked && <Toolbar editor={editor} />}
        <EditorContent editor={editor} className={styles.text} />
      </Card>

      {dialog === 'move' && (
        <MoveDialog
          title="Куда переместить запись"
          folders={folders}
          current={folder?.id ?? null}
          rootLabel="Без папки"
          onClose={() => setDialog(null)}
          onMove={(folderId) => {
            setDialog(null);
            void act((noteId) => repos.notes.update(noteId, { folderId }));
          }}
        />
      )}
      {dialog === 'purge' && (
        <ConfirmDialog
          title="Удалить запись навсегда?"
          confirm="Удалить навсегда"
          onClose={() => setDialog(null)}
          onConfirm={() => {
            setDialog(null);
            void attempt(() => repos.notes.softDelete(id)).then((done) => done && navigate(placePath(place)));
          }}
        >
          Она исчезнет на всех устройствах. Вернуть её будет нельзя.
        </ConfirmDialog>
      )}
    </div>
  );
}

/** В записи есть то, чего эта версия не знает. Показываем текст и не даём править: правка стёрла бы незнакомое. */
function UnknownFormat({ initial, back }: NoteEditorProps) {
  return (
    <div className={styles.shell}>
      <Card className={styles.card} bodyClassName={styles.body}>
        {back}
        <div className={styles.notice} role="status">
          <p>{outdatedText}</p>
        </div>
        <h2 className={styles.title}>{initial?.title || 'Без названия'}</h2>
        <p className={styles.plain}>{initial?.plainText}</p>
      </Card>
    </div>
  );
}
