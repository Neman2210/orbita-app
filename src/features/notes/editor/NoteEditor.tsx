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
import { useNavigate, type NavigateFunction } from 'react-router';
import { repos, type Folder, type Note } from '@/data';
import { Button, Card, IconButton, showToast } from '@/design';
import { cx } from '@/lib/cx';
import { formatDateTime } from '@/lib/date';
import { getPlatform } from '@/platform';
import { ConfirmDialog, MoveDialog } from '../dialogs';
import { attempt, folderOf, outdatedText, trashNote, untrashNote } from '../model/actions';
import { unsaved } from '../model/unsaved';
import { placePath, type Place } from '../model/view';
import { SwatchButton } from '../SwatchButton';
import { contentOf, parseDoc } from './content';
import { cleanPastedHtml, extensions, safeUrl } from './extensions';
import { showDoc } from './merge';
import { NoteSession, type NoteText } from './session';
import { Toolbar } from './Toolbar';
import styles from './NoteEditor.module.css';

interface NoteEditorProps {
  id: string;
  /** Запись на момент открытия. `null`: новая, в базе её ещё нет. */
  initial: Note | null;
  /** Начата только что: пустая в базе не остаётся. */
  fresh: boolean;
  /** Она же сейчас, с правками из других окон. */
  current: Note | null;
  place: Place;
  folders: readonly Folder[];
  /** Ссылка назад на телефоне. */
  back: ReactNode;
  onMoved: (id: string) => void;
}

const schema = getSchema(extensions);

/** Что показать: несохранённое важнее того, что в базе. `null`: содержимое понятно не целиком. */
function readTexts({ id, initial }: NoteEditorProps) {
  const previous = unsaved.find(id);
  const draft = previous?.draft();
  const record = draft ? draft.base : initial;
  try {
    const saved = { title: record?.title ?? '', doc: parseDoc(schema, record?.content ?? null) };
    const text = draft ? { title: draft.title, doc: parseDoc(schema, draft.content) } : saved;
    return { record, saved, text, previous, draft };
  } catch {
    return null;
  }
}

export default function NoteEditor(props: NoteEditorProps) {
  const [texts] = useState(() => readTexts(props));
  return texts ? <OpenNote {...props} texts={texts} /> : <UnknownFormat {...props} />;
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
function openSession({ id, fresh, place }: NoteEditorProps, texts: NonNullable<ReturnType<typeof readTexts>>) {
  const { record, saved, text, previous, draft } = texts;
  const editor = new Editor({
    extensions,
    content: text.doc.toJSON() as Content,
    editorProps: {
      attributes: { role: 'textbox', 'aria-multiline': 'true', 'aria-label': 'Текст записи' },
      transformPastedHTML: cleanPastedHtml,
      handleDOMEvents: {
        click: (view, event) => onLinkClick(event, view.editable),
        auxclick: (view, event) => onLinkClick(event, view.editable),
      },
    },
  });
  // У редактора своя схема: документы переносим в неё.
  const own = ({ title, doc }: NoteText): NoteText => ({ title, doc: editor.schema.nodeFromJSON(doc.toJSON()) });
  const session = new NoteSession({
    id,
    record,
    text: { title: text.title, doc: editor.state.doc },
    saved: own(saved),
    folderId: draft ? draft.folderId : place === 'all' || place === 'trash' ? null : place,
    conflictOf: draft?.conflictOf,
    fresh,
    previous,
  });
  return { editor, session };
}

function OpenNote({ texts, ...props }: NoteEditorProps & { texts: NonNullable<ReturnType<typeof readTexts>> }) {
  const { id, current: record, fresh, place, folders, back, onMoved } = props;
  const navigate = useNavigate();
  const titleField = useRef<HTMLTextAreaElement>(null);
  const [moving, setMoving] = useState(false);

  const [{ editor, session }] = useState(() => openSession(props, texts));
  const { title, status, gone, unreadable } = useSyncExternalStore(session.subscribe, session.read);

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
    if (record) session.receive(record);
  }, [record, session]);

  // Стёртая новая запись для владельца всё ещё новая.
  const current = record?.deletedAt !== null && gone !== 'deleted' ? null : record;
  const locked = gone !== null;
  useEffect(() => {
    if (editor.isEditable === locked) editor.setEditable(!locked, false);
  }, [editor, locked]);

  // Пока iPhone открывает приложение по нажатию в виджете, страница ещё скрыта и клавиатура не появилась бы.
  useEffect(() => {
    if (!fresh) return;
    const focus = () => {
      if (document.visibilityState === 'hidden') return;
      document.removeEventListener('visibilitychange', focus);
      titleField.current?.focus();
    };
    document.addEventListener('visibilitychange', focus);
    focus();
    return () => document.removeEventListener('visibilitychange', focus);
  }, [fresh]);

  /** Действие с записью. Новая сначала попадает в базу. */
  const act = (action: (noteId: string) => Promise<unknown>) => attempt(async () => action(await session.ensure()));

  async function toTrash() {
    const blank = title.trim() === '' && contentOf(editor.state.doc) === null;
    if (blank && !current) {
      void navigate(placePath(place), leaving);
      return;
    }
    let noteId = id;
    const done = await act(async (saved) => {
      noteId = saved;
      await trashNote(saved);
    });
    if (done) leaveTrashed(navigate, place, noteId);
  }

  if (unreadable) return <UnknownFormat {...props} />;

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
              <IconButton icon={FolderInput} label="Переместить в папку" onClick={() => setMoving(true)} />
              <IconButton icon={Trash2} label="В корзину" onClick={() => void toTrash()} />
            </div>
          )}
        </div>

        {gone && <GoneNotice id={id} gone={gone} place={place} />}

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

      {moving && (
        <MoveDialog
          title="Куда переместить запись"
          folders={folders}
          current={folder?.id ?? null}
          rootLabel="Без папки"
          onClose={() => setMoving(false)}
          onMove={(folderId) => {
            setMoving(false);
            void act((noteId) => repos.notes.update(noteId, { folderId }));
          }}
        />
      )}
    </div>
  );
}

/** Переход к списку, когда записи на экране больше нет. */
const leaving = { state: { focusList: true } };

function leaveTrashed(navigate: NavigateFunction, place: Place, id: string): void {
  void navigate(placePath(place), leaving);
  showToast({
    text: 'Запись в корзине',
    action: { label: 'Вернуть', onSelect: () => void attempt(() => untrashNote(id)) },
  });
}

/** Запись в корзине или удалена: вернуть либо удалить навсегда. */
function GoneNotice({ id, gone, place }: { id: string; gone: 'trashed' | 'deleted'; place: Place }) {
  const navigate = useNavigate();
  const [purging, setPurging] = useState(false);
  return (
    <div className={styles.notice} role="status">
      <p>{gone === 'deleted' ? 'Эту запись удалили навсегда в другом месте.' : 'Запись в корзине, поэтому её нельзя править.'}</p>
      <Button size="sm" onClick={() => void attempt(() => untrashNote(id))}>
        Вернуть
      </Button>
      {gone === 'trashed' && (
        <Button size="sm" variant="danger" onClick={() => setPurging(true)}>
          Удалить навсегда
        </Button>
      )}
      {purging && (
        <ConfirmDialog
          title="Удалить запись навсегда?"
          confirm="Удалить навсегда"
          onClose={() => setPurging(false)}
          onConfirm={() => {
            setPurging(false);
            void attempt(() => repos.notes.softDelete(id)).then((done) => done && navigate(placePath(place), leaving));
          }}
        >
          Она исчезнет на всех устройствах. Вернуть её будет нельзя.
        </ConfirmDialog>
      )}
    </div>
  );
}

/**
 * В записи есть то, чего эта версия не знает. Показываем текст и не даём править: правка стёрла бы незнакомое.
 * Корзина меняет только пометку записи, содержимое остаётся нетронутым.
 */
function UnknownFormat({ id, current, back, place }: NoteEditorProps) {
  const navigate = useNavigate();
  const gone = !current ? null : current.deletedAt !== null ? 'deleted' : current.trashedAt !== null ? 'trashed' : null;
  return (
    <div className={styles.shell}>
      <Card className={styles.card} bodyClassName={styles.body}>
        <div className={styles.head}>
          {back}
          <p className={styles.info}>{current && formatDateTime(new Date(current.updatedAt))}</p>
          {!gone && (
            <div className={styles.actions}>
              <IconButton
                icon={Trash2}
                label="В корзину"
                onClick={() => void attempt(() => trashNote(id)).then((done) => done && leaveTrashed(navigate, place, id))}
              />
            </div>
          )}
        </div>
        {gone && <GoneNotice id={id} gone={gone} place={place} />}
        <div className={styles.notice} role="status">
          <p>{outdatedText}</p>
        </div>
        <h2 className={styles.title}>{current?.title || 'Без названия'}</h2>
        <p className={styles.plain}>{current?.plainText}</p>
      </Card>
    </div>
  );
}
