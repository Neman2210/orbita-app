import { Bell, CalendarDays, ChevronDown, GraduationCap, Lightbulb, Medal, Megaphone, Paperclip, Pin, Trophy, type LucideIcon } from 'lucide-react';
import type { CSSProperties } from 'react';
import { Link } from 'react-router';
import { Card } from '@/design';
import { campusOrigin } from '@/platform';
import { campusNow, type IsoDate } from '@/lib/date';
import { useNow } from '@/lib/useNow';
import styles from './campus.module.css';
import { parseBody, type Announcement, type Block, type CampusNotification, type Inline, type NotificationKind, type Observation } from './engine';
import { ExternalLink } from './ExternalLink';
import { groupLinks } from './links';
import { PartCard } from './PartCard';
import { usePart } from './state';
import { momentText } from './text';

const kindIcons: Record<NotificationKind, LucideIcon> = {
  announcement: Megaphone,
  grade: Medal,
  exam: GraduationCap,
  schedule: CalendarDays,
  course: GraduationCap,
  observation: Lightbulb,
  achievement: Trophy,
  general: Bell,
};

export function NewsTab() {
  const { date: today } = campusNow(useNow());
  return (
    <div className={styles.news}>
      <PartCard
        part="announcements"
        icon={Megaphone}
        caption="Объявления"
        isEmpty={({ items }) => items.length === 0}
        emptyTitle="Объявлений нет"
      >
        {({ items }) => (
          <ul className={styles.rows}>
            {[...items]
              .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.publishedAt.at - a.publishedAt.at)
              .map((item) => (
                <Entry key={item.id} item={item} today={today} />
              ))}
          </ul>
        )}
      </PartCard>
      <div className={styles.stack}>
        <Observations today={today} />
        <PartCard
          part="notifications"
          icon={Bell}
          caption="Уведомления"
          isEmpty={({ items }) => items.length === 0}
          emptyTitle="Уведомлений нет"
        >
          {({ items }) => (
            <>
              <ul className={styles.rows}>
                {items.map((item) => (
                  <Notification key={item.id} item={item} today={today} />
                ))}
              </ul>
              <p className={styles.footnote}>Прочитанными они отмечаются только на сайте.</p>
            </>
          )}
        </PartCard>
      </div>
    </div>
  );
}

const Unread = () => (
  <span className={styles.unread}>
    <span className="visually-hidden">не прочитано</span>
  </span>
);

function Entry({ item, today }: { item: Announcement; today: IsoDate }) {
  const { title, body, bodyFormat, publishedAt, pinned, important, read, author, courses, attachments, incomplete } = item;
  return (
    <li>
      <details className={styles.entry}>
        <summary>
          <span className={styles.taskText}>
            <strong>
              {!read && <Unread />}
              {title}
            </strong>
            <span>{[momentText(publishedAt, today), author, courses.join(', ')].filter(Boolean).join(', ')}</span>
            {(pinned || important) && (
              <span className={styles.marks}>
                {pinned && (
                  <span>
                    <Pin size={13} aria-hidden />
                    Закреплено
                  </span>
                )}
                {important && <span data-important>Важно</span>}
              </span>
            )}
          </span>
          <ChevronDown size={18} aria-hidden />
        </summary>
        <div className={styles.body}>
          {incomplete && <p className={styles.note}>Текст дошёл не полностью, целиком он есть на сайте.</p>}
          <Blocks blocks={parseBody(body, bodyFormat)} />
          {attachments.length > 0 && (
            <ul className={styles.files}>
              {attachments.map(({ title: name, url }, index) => (
                <li key={`${index}${name}`}>
                  <Paperclip size={15} aria-hidden />
                  {url ? <ExternalLink href={url} label={name} isFile /> : name}
                </li>
              ))}
            </ul>
          )}
        </div>
      </details>
    </li>
  );
}

const Words = ({ content }: { content: readonly Inline[] }) =>
  groupLinks(content).map(({ href, parts }, index) => {
    const words = parts.map(({ text, bold }, part) => (bold ? <strong key={part}>{text}</strong> : <span key={part}>{text}</span>));
    return href === null ? (
      <span key={index}>{words}</span>
    ) : (
      <ExternalLink key={index} href={href} label={parts.map(({ text }) => text).join('')}>
        {words}
      </ExternalLink>
    );
  });

/** Чужой текст: только эти элементы, без HTML. */
const Blocks = ({ blocks }: { blocks: readonly Block[] }) =>
  blocks.map((block, index) => {
    if (block.type !== 'list') {
      return (
        <p key={index} className={block.type === 'heading' ? styles.heading : undefined}>
          <Words content={block.content} />
        </p>
      );
    }
    const List = block.ordered ? 'ol' : 'ul';
    return (
      <List key={index}>
        {block.items.map(({ depth, content }, item) => (
          <li key={item} style={{ '--depth': depth } as CSSProperties}>
            <Words content={content} />
          </li>
        ))}
      </List>
    );
  });

/** Страницы кампуса, у которых есть своя вкладка. */
const ownPages: Partial<Record<string, string>> = {
  [`${campusOrigin}/ru/assignments`]: '/campus/assignments',
  [`${campusOrigin}/ru/grades`]: '/campus/grades',
  [`${campusOrigin}/ru/attendance`]: '/campus/grades',
  [`${campusOrigin}/ru/schedule`]: '/campus',
};

function Observations({ today }: { today: IsoDate }) {
  const items = usePart('observations')?.data ?? [];
  if (items.length === 0) return null;
  const target = ({ link }: Observation) => {
    const page = link === null ? undefined : ownPages[link];
    if (page) return <Link to={page} className={styles.link}>Показать</Link>;
    return link && <ExternalLink href={link} label="Открыть на сайте" />;
  };
  return (
    <Card icon={Lightbulb} caption="Кампус заметил">
      <ul className={styles.rows}>
        {items.map((item, index) => (
          <li key={index} className={styles.notification}>
            <Lightbulb size={18} aria-hidden />
            <span className={styles.taskText}>
              <strong>{item.message}</strong>
              {item.createdAt && <span>{momentText(item.createdAt, today)}</span>}
            </span>
            {target(item)}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Notification({ item, today }: { item: CampusNotification; today: IsoDate }) {
  const Icon = kindIcons[item.kind];
  return (
    <li className={styles.notification}>
      <Icon size={18} aria-hidden />
      <span className={styles.taskText}>
        <strong>
          {!item.read && <Unread />}
          {item.title}
        </strong>
        {item.message && <span>{item.message}</span>}
        <span>{momentText(item.createdAt, today)}</span>
      </span>
    </li>
  );
}
