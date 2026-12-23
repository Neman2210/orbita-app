import { NotebookPen, Pin, SquarePen } from 'lucide-react';
import type { CSSProperties } from 'react';
import { Link, useNavigate } from 'react-router';
import type { WidgetProps, WidgetSize } from '@/app/feature';
import { repos, useLive } from '@/data';
import { Card, EmptyState, IconButton } from '@/design';
import { cx } from '@/lib/cx';
import { useToday } from '@/lib/useNow';
import { byRecent, newNotePath, noteDate, notePath, notePreview, noteTitle } from './model/view';
import styles from './NotesWidget.module.css';

const limits: Record<WidgetSize, number> = { S: 1, M: 6, L: 8, XL: 8 };

/** Закреплённые и последние записи. Нажатие открывает запись, кнопка в углу создаёт новую. */
export default function NotesWidget({ size }: WidgetProps) {
  const navigate = useNavigate();
  useToday();
  const notes = useLive(
    async () =>
      (await repos.notes.list({ filter: (note) => note.trashedAt === null, sort: byRecent })).slice(0, limits[size]),
    [size],
  );

  return (
    <Card
      icon={NotebookPen}
      caption="Заметки"
      action={
        <IconButton
          size="sm"
          icon={SquarePen}
          label="Новая запись"
          className={styles.create}
          onClick={() => void navigate(newNotePath)}
        />
      }
    >
      {notes?.length === 0 && (
        <EmptyState
          compact
          title="Записей пока нет"
          text={size !== 'S' && 'Закреплённые и последние записи будут под рукой.'}
        />
      )}
      {notes && notes.length > 0 && (
        <div className={styles.frame}>
          <ul className={size === 'S' ? styles.single : styles.list}>
            {notes.map((note) => (
              <li key={note.id}>
                <Link
                  to={notePath(note.id)}
                  className={cx(styles.item, note.color && styles.colored)}
                  style={note.color ? ({ '--note': `var(--swatch-${note.color})` } as CSSProperties) : undefined}
                >
                  <span className={styles.title}>
                    <span>{noteTitle(note)}</span>
                    {note.pinned && <Pin size={13} role="img" aria-label="Закреплена" />}
                  </span>
                  <span className={styles.preview}>
                    {size === 'S'
                      ? notePreview(note) || noteDate(note.updatedAt)
                      : [noteDate(note.updatedAt), notePreview(note)].filter(Boolean).join(' · ')}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}
