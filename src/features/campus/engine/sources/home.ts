import { z } from '@/data';
import { firstOf, idField, labelOf, labelsField, linkField, momentField, optionalText, safeUrl, softFlag, softText, titleField } from '../fields';
import { findList, isRecord, Report, type Parsed } from '../find';
import type { FlightPage } from '../flight';
import type { CampusMoment } from '../time';

export type Attachment = { title: string; url: string | null };

export type Announcement = {
  id: string;
  title: string;
  /** Чужой текст. Показывать только через `parseBody`. */
  body: string;
  bodyFormat: string | null;
  publishedAt: CampusMoment;
  pinned: boolean;
  important: boolean;
  read: boolean;
  author: string | null;
  courses: string[];
  attachments: Attachment[];
  /** Часть записи не дошла: например, текст пуст или оборван. */
  incomplete: boolean;
};

export type AnnouncementsData = { items: Announcement[]; unread: number };

export type Observation = {
  /** `GRADE_DROP`, `DEADLINES_SOON` или новый вид. */
  type: string;
  message: string;
  link: string | null;
  createdAt: CampusMoment | null;
  seen: boolean;
};

const attachmentsField = z.unknown().optional().transform((value): Attachment[] =>
  (Array.isArray(value) ? (value as unknown[]) : []).flatMap((item) => {
    const link = isRecord(item) ? safeUrl(firstOf(item.url, item.href, item.fileUrl, item.link)) : safeUrl(item);
    const name = isRecord(item) ? firstOf(item.fileName, item.filename, item.originalName) : null;
    const title = labelOf(name) ?? (isRecord(item) ? labelOf(item) : null) ?? link;
    return title === null ? [] : [{ title, url: link }];
  }),
);

const announcementSchema = z
  .object({
    id: idField,
    title: titleField,
    body: optionalText,
    bodyFormat: softText,
    publishedAt: momentField,
    pinned: softFlag,
    important: softFlag,
    read: softFlag,
    createdByName: softText,
    courses: labelsField,
    attachments: attachmentsField,
  })
  .transform(({ createdByName, body, ...rest }): Omit<Announcement, 'incomplete'> => ({ ...rest, body: body ?? '', author: createdByName }));

const observationSchema = z
  .object({
    type: titleField,
    messageRu: softText,
    message: softText,
    link: linkField,
    createdAt: momentField.nullish().catch(null),
    seen: softFlag,
  })
  .transform(({ messageRu, message, createdAt, ...rest }, context): Observation => {
    const text = firstOf(messageRu, message);
    if (text !== null) return { ...rest, message: text, createdAt: createdAt ?? null };
    context.addIssue({ code: 'custom', path: ['messageRu'], message: 'Нет текста' });
    return z.NEVER;
  });

export const homeKeys = ['items', 'observations'] as const;

export function parseAnnouncements(page: FlightPage): Parsed<AnnouncementsData> {
  const report = new Report(page);
  const found = findList(
    page,
    {
      name: 'items',
      schema: announcementSchema,
      fields: ['title', 'body', 'publishedAt', 'pinned', 'important', 'createdByName'],
      // На странице бывают и другие `items`. Пустой список узнаётся только по соседям.
      // `ok: false` значит, что сайт сам не смог их загрузить.
      owner: (owner) => 'unread' in owner && 'ok' in owner && owner.ok !== false,
    },
    report,
  );
  if (!found) return report.changed('items');
  const unread = page.value(found.owner.unread);
  const data = {
    items: found.items.map((item): Announcement => ({ ...item, incomplete: found.partial.has(item) })),
    unread: typeof unread === 'number' ? unread : found.items.filter(({ read }) => !read).length,
  };
  return report.done(data, found.items.length);
}

export function parseObservations(page: FlightPage): Parsed<Observation[]> {
  const report = new Report(page);
  const shape = { name: 'observations', schema: observationSchema, fields: ['type', 'messageRu', 'createdAt', 'seen'] };
  const found = findList(page, shape, report);
  return found ? report.done(found.items, found.items.length) : report.changed('observations');
}
