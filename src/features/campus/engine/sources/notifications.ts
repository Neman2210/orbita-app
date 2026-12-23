import { z } from '@/data';
import { flagField, idField, momentField, optionalId, softText, titleField } from '../fields';
import { isRecord, readList, Report, type Parsed } from '../find';
import type { CampusMoment } from '../time';

export type NotificationKind = 'announcement' | 'grade' | 'exam' | 'schedule' | 'course' | 'observation' | 'achievement' | 'general';

export type CampusNotification = {
  id: string;
  /** Вид словами сайта. */
  type: string;
  /** `general`: вид неизвестен этой версии, показывается как обычное уведомление. */
  kind: NotificationKind;
  title: string;
  message: string;
  objectType: string | null;
  objectId: string | null;
  read: boolean;
  createdAt: CampusMoment;
};

export type NotificationsData = {
  items: CampusNotification[];
  unread: number;
  /** Для следующей страницы: `&before=<id>`. `null`: список пуст. */
  oldestId: string | null;
};

const kinds = new Map<string, NotificationKind>([
  ['ANNOUNCEMENT', 'announcement'],
  ['COURSE_ANNOUNCEMENT', 'announcement'],
  ['GRADE_POSTED', 'grade'],
  ['EXAM_CHANGED', 'exam'],
  ['EXAM_REMINDER_24H', 'exam'],
  ['EXAM_REMINDER_1H', 'exam'],
  ['SCHEDULE_PUBLISHED', 'schedule'],
  ['COURSE_FINALIZED', 'course'],
  ['AYA_OBSERVATION', 'observation'],
  ['BADGE_EARNED', 'achievement'],
  ['LEVEL_UP', 'achievement'],
]);

const notificationSchema = z
  .object({
    id: idField,
    type: z.string().catch(''),
    title: titleField,
    message: softText,
    objectType: softText,
    objectId: optionalId,
    read: flagField,
    createdAt: momentField,
  })
  .transform(
    (item): CampusNotification => ({ ...item, message: item.message ?? '', kind: kinds.get(item.type) ?? 'general' }),
  );

function parseJson(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

/** `/api/notifications` */
export function parseNotifications(body: string): Parsed<NotificationsData> {
  const report = new Report();
  const answer = parseJson(body);
  if (!isRecord(answer) || !Array.isArray(answer.items)) return report.changed('items');
  const items = readList(answer.items as unknown[], notificationSchema, 'items', report);
  if (items.length === 0 && answer.items.length > 0) return report.changed('items');
  const unread = typeof answer.unread === 'number' ? answer.unread : items.filter(({ read }) => !read).length;
  // По сырому списку: если последняя запись не прочиталась, следующая страница не должна начаться раньше.
  const last = (answer.items as unknown[]).at(-1);
  const id = idField.safeParse(isRecord(last) ? last.id : null);
  return report.done({ items, unread, oldestId: id.data ?? items.at(-1)?.id ?? null }, items.length);
}

/** `/api/notifications/count` */
export function parseUnreadCount(body: string): Parsed<number> {
  const report = new Report();
  const answer = parseJson(body);
  const unread = isRecord(answer) ? answer.unread : null;
  return typeof unread === 'number' && Number.isInteger(unread) && unread >= 0 ? report.done(unread, 1) : report.changed('unread');
}
