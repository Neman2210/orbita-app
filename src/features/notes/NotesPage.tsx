import { ChevronLeft, NotebookPen, SquarePen } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { newId, repos, useLive } from '@/data';
import { Button, Card, EmptyState, PageHeader } from '@/design';
import { useIsPhone } from '@/lib/useMediaQuery';
import { loadEditor } from './editor/load';
import { FolderPane } from './FolderPane';
import { NotePane } from './NotePane';
import { NoteList } from './NoteList';
import { foldersPath, notePath, placeTitle, type Place } from './model/view';
import styles from './NotesPage.module.css';

/**
 * ПК: папки, список и запись рядом. Телефон: по одному экрану, как в заметках iPhone.
 * Адреса: `/notes`, `/notes/folders`, `/notes/<id>`, `/notes/new`; место в `?folder=<id>|trash`.
 */
export default function NotesPage() {
  const path = useParams()['*'] ?? '';
  const [params] = useSearchParams();
  const draft = (useLocation().state as { draft?: boolean } | null)?.draft === true;
  const navigate = useNavigate();
  const isPhone = useIsPhone();
  const folders = useLive(() => repos.folders.list(), []);
  const notes = useLive(() => repos.notes.list(), []);
  const [search, setSearch] = useState('');
  /** Правка переехала в новую запись, а редактор тот же: ключ остаётся прежним, курсор на месте. */
  const [moved, setMoved] = useState<{ from: string; to: string } | null>(null);

  // Редактор большой и грузится отдельно. Пока владелец смотрит на список, он уже подъезжает.
  useEffect(() => void loadEditor().catch(() => undefined), []);

  const asked = params.get('folder');
  const known = asked === 'trash' || !folders || folders.some((folder) => folder.id === asked);
  const place: Place = asked !== null && known ? asked : 'all';
  const target = place === 'trash' ? 'all' : place;
  const openId = path === '' || path === 'folders' || path === 'new' ? null : path;
  const view = openId ? 'note' : path === 'folders' ? 'folders' : 'list';

  useEffect(() => {
    if (isPhone) window.scrollTo(0, 0);
  }, [isPhone, view, openId]);

  if (path === 'new') return <NewNote place={target} />;

  const create = () => {
    setSearch('');
    void navigate(notePath(newId(), target), { state: { draft: true } });
  };
  const createButton = (
    <Button variant="primary" icon={SquarePen} onClick={create}>
      Новая запись
    </Button>
  );

  const ready = folders !== undefined && notes !== undefined;
  const paneKey = moved && moved.to === openId ? moved.from : openId;
  const note = ready && openId && (
    <NotePane
      key={paneKey}
      id={openId}
      draft={draft}
      place={place}
      folders={folders}
      onMoved={(id) => {
        setMoved({ from: paneKey ?? id, to: id });
        void navigate(notePath(id, place), { replace: true });
      }}
    />
  );
  const list = ready && (
    <NoteList
      folders={folders}
      notes={notes}
      place={place}
      openId={openId}
      search={search}
      onSearch={setSearch}
      className={styles.pane}
    />
  );
  const folderPane = (current: Place | null) =>
    ready && (
      <FolderPane folders={folders} notes={notes} place={current} onOpen={() => setSearch('')} className={styles.pane} />
    );

  if (isPhone) {
    if (view === 'note') {
      return (
        <>
          <h1 className="visually-hidden">Заметки</h1>
          {note}
        </>
      );
    }
    return (
      <div className={styles.screen}>
        {view === 'list' && (
          <Link to={foldersPath} className={styles.back}>
            <ChevronLeft size={20} aria-hidden />
            Папки
          </Link>
        )}
        <PageHeader
          title={view === 'folders' ? 'Папки' : place === 'all' ? 'Заметки' : placeTitle(place, folders ?? [])}
          actions={view === 'list' && createButton}
        />
        {view === 'folders' ? folderPane(null) : list}
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <PageHeader title="Заметки" actions={createButton} />
      <div className={styles.columns}>
        {folderPane(place)}
        {list}
        {note || (
          <Card className={styles.pane}>
            {ready && (
              <EmptyState
                icon={NotebookPen}
                title={notes.length > 0 ? 'Выбери запись' : 'Здесь будет твоя запись'}
                text="Чек-листы, заголовки, цвет и выделение. Всё сохраняется само и открывается без сети."
              />
            )}
          </Card>
        )}
      </div>
    </div>
  );
}

/** `/notes/new`: так запись создают из виджета. Адрес сразу меняется на настоящий. */
function NewNote({ place }: { place: Place }) {
  const [id] = useState(newId);
  return (
    <>
      <h1 className="visually-hidden">Заметки</h1>
      <Navigate to={notePath(id, place)} replace state={{ draft: true }} />
    </>
  );
}

