import { ChevronLeft, FileQuestion } from 'lucide-react';
import { lazy, Suspense, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { repos, useLive, type Folder, type Note } from '@/data';
import { Card, EmptyState } from '@/design';
import { useIsPhone } from '@/lib/useMediaQuery';
import { loadEditor } from './editor/load';
import { prepareNote } from './model/journal';
import { placePath, placeTitle, type Place } from './model/view';
import styles from './NotePane.module.css';

const NoteEditor = lazy(loadEditor);

/** Одна запись: дожидается несохранённого, читает её и открывает редактор. */
export function NotePane({
  id,
  draft,
  place,
  folders,
  onMoved,
}: {
  id: string;
  /** Новая запись: в базе появится с первой буквой. */
  draft: boolean;
  place: Place;
  folders: readonly Folder[];
  onMoved: (id: string) => void;
}) {
  const [opened, setOpened] = useState<{ record: Note | null } | null>(null);
  const live = useLive(() => repos.notes.get(id), [id]);

  useEffect(() => {
    let active = true;
    prepareNote(id).then(
      (record) => active && setOpened({ record }),
      (error: unknown) => {
        console.error('Заметки: запись не прочитана', error);
        if (active) setOpened({ record: null });
      },
    );
    return () => {
      active = false;
    };
  }, [id]);

  const back = <BackLink place={place} folders={folders} />;
  if (!opened) return <Card className={styles.pane}>{back}</Card>;

  const missing = opened.record ? opened.record.deletedAt !== null : !draft;
  if (missing) {
    return (
      <Card className={styles.pane}>
        {back}
        <EmptyState icon={FileQuestion} title="Такой записи нет" text="Её удалили навсегда или ссылка устарела." />
      </Card>
    );
  }
  return (
    <Suspense fallback={<Card className={styles.pane}>{back}</Card>}>
      <NoteEditor
        initial={opened.record}
        id={id}
        current={live?.id === id ? live : opened.record}
        place={place}
        folders={folders}
        back={back}
        onMoved={onMoved}
      />
    </Suspense>
  );
}

function BackLink({ place, folders }: { place: Place; folders: readonly Folder[] }) {
  if (!useIsPhone()) return null;
  return (
    <Link to={placePath(place)} className={styles.back}>
      <ChevronLeft size={20} aria-hidden />
      <span>{placeTitle(place, folders)}</span>
    </Link>
  );
}
