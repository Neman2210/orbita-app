import { z } from '@/data';

/** Чат умеет только добавлять. Других действий здесь нет намеренно: ни правил, ни ответ модели их не выразят. */
const title = z.string().trim().max(300);
const named = title.min(1);
const date = z.iso.date();
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const endTime = z.union([time, z.literal('24:00')]);
const weekday = z.number().int().min(1).max(7);
const year = z.number().int().min(2000).max(2200);

const recurrence = z.strictObject({
  freq: z.enum(['daily', 'weekly', 'monthly']),
  interval: z.number().int().min(1).max(99),
  weekdays: z.array(weekday).max(7),
  until: date.nullable(),
});

const when = { date: date.nullable(), startTime: time.nullable(), endTime: endTime.nullable(), recurrence: recurrence.nullable() };
type When = z.output<z.ZodObject<typeof when>>;
const isOrdered = ({ startTime, endTime: end }: When) => end === null || (startTime !== null && end > startTime);
const isPlaced = ({ date: day, startTime, recurrence: rule }: When) =>
  day !== null ? !rule?.until || rule.until >= day : startTime === null && rule === null;

/** Одна запись, готовая к сохранению. */
export const actionSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('task'), title: named, ...when }).refine(isOrdered).refine(isPlaced),
  z.strictObject({ kind: z.literal('note'), text: z.string().trim().min(1).max(2000), folderId: z.uuid().nullable() }),
  z.strictObject({ kind: z.literal('goal'), title: named, year, target: z.number().positive().nullable(), unit: z.string().trim().max(20) }),
  z.strictObject({ kind: z.literal('habit'), title: named, weekdays: z.array(weekday).min(1).max(7), timesPerDay: z.number().int().min(1).max(50) }),
  z.strictObject({ kind: z.literal('project'), title: named }),
  z.strictObject({ kind: z.literal('link'), title: named, url: z.url({ protocol: /^https?$/ }) }),
]);
export type Action = z.output<typeof actionSchema>;

/** То же, пока не всё известно: пустое название и `null` значат «не сказано», о них спросим. */
export const proposalSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('task'), title, ...when }).refine(isOrdered),
  z.strictObject({ kind: z.literal('note'), text: z.string().trim().max(2000), folder: z.string().trim().max(120).nullable() }),
  z.strictObject({ kind: z.literal('goal'), title, year: year.nullable(), target: z.number().positive().nullable(), unit: z.string().trim().max(20) }),
  z.strictObject({ kind: z.literal('habit'), title, weekdays: z.array(weekday).max(7).nullable(), timesPerDay: z.number().int().min(1).max(50) }),
  z.strictObject({ kind: z.literal('project'), title }),
  z.strictObject({ kind: z.literal('link'), title, url: z.string().trim().max(2000).nullable() }),
]);
export type Proposal = z.output<typeof proposalSchema>;
export type TaskProposal = Extract<Proposal, { kind: 'task' }>;

/** Больше из одной фразы не бывает: скорее, её поняли неверно. */
export const maxActions = 5;

/** Ответ модели целиком. */
export const modelReplySchema = z.strictObject({
  actions: z.array(proposalSchema).max(maxActions),
  question: z.string().trim().max(400).nullable(),
});
