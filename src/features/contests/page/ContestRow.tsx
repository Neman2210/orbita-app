import { Bookmark, BookmarkCheck, ExternalLink, EyeOff, NotebookPen, Send, Undo2 } from 'lucide-react';
import { memo, type MouseEvent } from 'react';
import { Button, IconButton } from '@/design';
import type { IsoDate } from '@/lib/date';
import { cx } from '@/lib/cx';
import { setStatus, type MarkStatus } from '../marks';
import { geoTitles, leftText, shortDate, type Contest } from '../view';
import styles from './ContestRow.module.css';
import { linkProps } from './openLink';

/** Строка исчезнет, и фокус пропал бы вместе с ней: переводим его на соседнюю. */
function focusNeighbour({ currentTarget }: MouseEvent): void {
  const row = currentTarget.closest('li');
  const neighbour = row?.nextElementSibling ?? row?.previousElementSibling;
  neighbour?.querySelector<HTMLElement>('a')?.focus({ preventScroll: true });
}

export const ContestRow = memo(function ContestRow({
  contest,
  today,
  onNote,
}: {
  contest: Contest;
  today: IsoDate;
  onNote: (contest: Contest) => void;
}) {
  const { event, mark, marks, gone, due, dueWord, left } = contest;
  const status = mark?.status ?? null;
  const soon = left !== null && left >= 0 && left <= 3;
  const place = event.place && event.place.toLowerCase() !== 'online' ? event.place : geoTitles[event.geo];
  const facts = gone
    ? ['Источник больше не показывает это событие']
    : [event.type, place, event.prize && `приз ${event.prize}`, event.audience.join(', ')].filter(Boolean);
  const setMark = (next: MarkStatus | null) => void setStatus(event, marks, next);

  return (
    <li className={styles.row}>
      <p className={cx(styles.when, soon && styles.soon, left !== null && left < 0 && styles.past)}>
        <strong>{due ? shortDate(due, today) : 'Без даты'}</strong>
        {due && left !== null && (
          <span>{left < 0 ? leftText(left) : left <= 30 ? `${dueWord}, ${leftText(left)}` : dueWord}</span>
        )}
      </p>
      <div className={styles.body}>
        <h3 className={styles.title}>
          <a {...linkProps(event.url)}>{event.title}</a>
          {event.isNew && <span className={styles.fresh}>новое</span>}
        </h3>
        <p className={styles.facts}>{facts.join(' · ')}</p>
        {event.about && <p className={styles.about}>{event.about}</p>}
        {event.notes.length > 0 && <p className={styles.notes}>{event.notes.join(' · ')}</p>}
        {mark?.note && <p className={styles.own}>{mark.note}</p>}
        <p className={styles.sources}>
          <span>{event.source}</span>
          {event.link && (
            <a {...linkProps(event.link)}>
              Страница события <ExternalLink size={12} aria-hidden />
            </a>
          )}
          {event.also.map(({ source, url }) => (
            <a key={source} {...linkProps(url)}>
              {source} <ExternalLink size={12} aria-hidden />
            </a>
          ))}
        </p>
      </div>
      <div className={styles.actions} role="group" aria-label={`Отметки: ${event.title}`}>
        {status === 'hidden' ? (
          <Button
            size="sm"
            icon={Undo2}
            onClick={(click) => {
              focusNeighbour(click);
              setMark(mark?.note ? 'saved' : null);
            }}
          >
            Вернуть
          </Button>
        ) : (
          <>
            {status !== 'applied' && (
              <Button
                size="sm"
                icon={status ? BookmarkCheck : Bookmark}
                aria-pressed={status === 'saved'}
                className={cx(status === 'saved' && styles.on)}
                onClick={() => setMark(status ? null : 'saved')}
              >
                {status ? 'Сохранено' : 'Сохранить'}
              </Button>
            )}
            <Button
              size="sm"
              icon={Send}
              aria-pressed={status === 'applied'}
              className={cx(status === 'applied' && styles.on)}
              onClick={() => setMark(status === 'applied' ? 'saved' : 'applied')}
            >
              {status === 'applied' ? 'Заявка подана' : 'Подал заявку'}
            </Button>
            {status && <IconButton size="sm" icon={NotebookPen} label="Заметка" onClick={() => onNote(contest)} />}
            <IconButton
              size="sm"
              icon={EyeOff}
              label="Скрыть"
              onClick={(click) => {
                focusNeighbour(click);
                setMark('hidden');
              }}
            />
          </>
        )}
      </div>
    </li>
  );
});
