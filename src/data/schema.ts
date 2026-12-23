import { z } from './zod';

/** Имена цветов для пометки записей. Сами цвета лежат в токенах темы: `var(--swatch-<имя>)`. */
export const swatchNames = [
  'red',
  'orange',
  'yellow',
  'green',
  'cyan',
  'blue',
  'violet',
  'pink',
  'gray',
] as const;

const swatch = z.enum(swatchNames);
const isoDate = z.iso.date();
const timeOfDay = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Время в формате ЧЧ:ММ');
/** Конец может совпасть с полуночью следующего дня. */
const endTimeOfDay = z.union([timeOfDay, z.literal('24:00')]);
const timestamp = z.number().int().nonnegative();
/** 1 = понедельник, 7 = воскресенье. */
const weekday = z.number().int().min(1).max(7);
const order = z.number().default(0);
const json = z.json();

/**
 * Объект, который сохраняет незнакомые поля. Их могла записать версия новее на другом устройстве:
 * старая версия обязана вернуть их на сервер нетронутыми. В типах таких полей нет намеренно.
 */
const record = <T extends z.ZodRawShape>(shape: T) => z.looseObject(shape) as unknown as z.ZodObject<T>;

export const baseRecordSchema = record({
  id: z.uuid(),
  createdAt: timestamp,
  updatedAt: timestamp,
  deletedAt: timestamp.nullable(),
  deviceId: z.string().min(1),
});

const folderFields = record({
  name: z.string().min(1),
  parentId: z.uuid().nullable().default(null),
  color: swatch.nullable().default(null),
  order,
});

const noteFields = record({
  folderId: z.uuid().nullable().default(null),
  title: z.string().default(''),
  /** Документ Tiptap (`editor.getJSON()`); `null` у пустой записи. */
  content: json.default(null),
  /** Текст без разметки: для поиска и превью. */
  plainText: z.string().default(''),
  color: swatch.nullable().default(null),
  pinned: z.boolean().default(false),
  /** Корзина. Окончательное удаление из корзины делает `softDelete`. */
  trashedAt: timestamp.nullable().default(null),
  /** Заполнено у копии, сохранённой при конфликте синхронизации: id исходной записи. */
  conflictOf: z.uuid().nullable().default(null),
  order,
});

const recurrenceSchema = record({
  freq: z.enum(['daily', 'weekly', 'monthly']),
  /** Каждые N дней, недель или месяцев. */
  interval: z.number().int().min(1).default(1),
  /** Только для `weekly`. */
  weekdays: z.array(weekday).default([]),
  /** Последняя возможная дата повтора включительно. */
  until: isoDate.nullable().default(null),
});

const taskFields = record({
  title: z.string().min(1),
  note: z.string().default(''),
  /** `null`: без даты, лежит во входящих. У повторяющейся задачи это дата первого повтора. */
  date: isoDate.nullable().default(null),
  startTime: timeOfDay.nullable().default(null),
  endTime: endTimeOfDay.nullable().default(null),
  done: z.boolean().default(false),
  doneAt: timestamp.nullable().default(null),
  /** Место в топ-3 дня `date`. */
  top3Slot: z
    .union([z.literal(1), z.literal(2), z.literal(3)])
    .nullable()
    .default(null),
  recurrence: recurrenceSchema.nullable().default(null),
  /** У задачи, вынесенной из повторов: id исходной. */
  seriesId: z.uuid().nullable().default(null),
  goalId: z.uuid().nullable().default(null),
  color: swatch.nullable().default(null),
  /** Ссылка на источник, например задание кампуса. */
  sourceRef: z.string().nullable().default(null),
  order,
});

/**
 * Отметка одного повтора. Отдельная запись, а не список дат в задаче: отметки, сделанные без сети
 * на двух устройствах, складываются, а не затирают друг друга.
 */
const taskOccurrenceFields = record({
  taskId: z.uuid(),
  /** Дата повтора по расписанию. */
  date: isoDate,
  /** `skipped`: повтор убран или вынесен в отдельную задачу с `seriesId`. */
  status: z.enum(['done', 'skipped']),
});

const habitFields = record({
  title: z.string().min(1),
  icon: z.string().nullable().default(null),
  color: swatch.nullable().default(null),
  weekdays: z.array(weekday).default([1, 2, 3, 4, 5, 6, 7]),
  /** Сколько раз в день нужно отметить. */
  targetPerDay: z.number().int().min(1).default(1),
  archivedAt: timestamp.nullable().default(null),
  order,
});

const habitLogFields = record({
  habitId: z.uuid(),
  date: isoDate,
  count: z.number().int().min(0),
});

const goalFields = record({
  title: z.string().min(1),
  description: z.string().default(''),
  year: z.number().int().min(2000).max(2200),
  /** Числовая цель: `target` задан. Иначе прогресс считается по `milestones` или по `doneAt`. */
  target: z.number().positive().nullable().default(null),
  current: z.number().default(0),
  unit: z.string().default(''),
  milestones: z.array(record({ id: z.string(), title: z.string(), done: z.boolean() })).default([]),
  deadline: isoDate.nullable().default(null),
  doneAt: timestamp.nullable().default(null),
  color: swatch.nullable().default(null),
  order,
});

const webUrl = z.url({ protocol: /^https?$/ });

const launcherItemFields = record({
  title: z.string().min(1),
  /** `builtin`: Claude, ChatGPT, браузер, Telegram. `url`: ссылка. `program`: программа ПК. */
  kind: z.enum(['builtin', 'url', 'program']),
  builtinId: z.enum(['claude', 'chatgpt', 'browser', 'telegram']).nullable().default(null),
  /** Ссылка для `url`. Путь программы сюда не пишется: он остаётся на ПК, в хранилище main по id ярлыка. */
  url: webUrl.nullable().default(null),
  /** Ссылка или схема для iPhone, например `tg://`. */
  iosUrl: z.string().nullable().default(null),
  icon: z.string().nullable().default(null),
  color: swatch.nullable().default(null),
  order,
});

const launcherSetFields = record({
  title: z.string().min(1),
  icon: z.string().nullable().default(null),
  color: swatch.nullable().default(null),
  itemIds: z.array(z.uuid()).default([]),
  order,
});

const projectFields = record({
  title: z.string().min(1),
  description: z.string().default(''),
  status: z.enum(['active', 'paused', 'done']).default('active'),
  color: swatch.nullable().default(null),
  icon: z.string().nullable().default(null),
  links: z.array(record({ title: z.string(), url: webUrl })).default([]),
  /** Источники статистики. `type` = id адаптера, `ref` = `owner/repo`, id канала и т. п. Ключей здесь нет. */
  sources: z.array(record({ type: z.string().min(1), ref: z.string().min(1) })).default([]),
  order,
});

const metricSnapshotFields = record({
  projectId: z.uuid(),
  /** id адаптера: `github`, `youtube`. */
  source: z.string().min(1),
  ref: z.string().min(1),
  /** Например `stars`, `subscribers`, `views`. */
  metric: z.string().min(1),
  date: isoDate,
  value: z.number(),
});

const settingFields = record({ key: z.string().min(1), value: json });

export const externalSources = ['campus', 'contests'] as const;
const externalSource = z.enum(externalSources);
export type ExternalSource = z.output<typeof externalSource>;

export const externalEventKinds = ['lecture', 'practice', 'exam', 'deadline', 'other'] as const;

/**
 * Занятие, экзамен или срок из внешнего источника. Только на этом устройстве: не синхронизируется и
 * не попадает в копию. Каждый источник пишет и удаляет только свои строки.
 * Время местное, как у источника (Алматы), без пересчёта в часовой пояс устройства.
 */
export const externalEventSchema = z.object({
  /** `<источник>:<externalId>`, ставится сам. */
  id: z.string().min(1),
  source: externalSource,
  /** Стабильный id внутри источника, одинаковый при каждом обновлении. */
  externalId: z.string().min(1),
  kind: z.enum(externalEventKinds),
  title: z.string().min(1),
  courseId: z.string().nullable().default(null),
  date: isoDate,
  /** `null`: время не указано. У срока это время сдачи. */
  startTime: timeOfDay.nullable().default(null),
  endTime: endTimeOfDay.nullable().default(null),
  room: z.string().nullable().default(null),
  teachers: z.array(z.string()).default([]),
  online: z.boolean().default(false),
  url: webUrl.nullable().default(null),
  /** Состояние словами источника: `SUBMITTED`, `applied`, отмена занятия и т. п. */
  status: z.string().nullable().default(null),
  /** Когда данные получены. */
  updatedAt: timestamp,
});

export type ExternalEvent = z.output<typeof externalEventSchema>;
export type ExternalEventKind = ExternalEvent['kind'];
/** То, что передают в `replaceRange`: `id`, `source` и `updatedAt` ставятся сами. */
export type ExternalEventInput = Omit<z.input<typeof externalEventSchema>, 'id' | 'source' | 'updatedAt'>;

const contestMarkFields = record({
  /** Ключ события из поиска, одинаковый на всех устройствах. */
  eventKey: z.string().min(1),
  status: z.enum(['saved', 'applied', 'hidden']),
  note: z.string().default(''),
  /** Копия на момент отметки: сохранённое видно на устройстве, где поиска не было. */
  title: z.string().min(1),
  url: webUrl,
  deadline: isoDate.nullable().default(null),
  start: isoDate.nullable().default(null),
  source: z.string().default(''),
  /** Ключи и адреса события во всех источниках: отметка находит его, когда главный источник пропал. */
  aliases: z.array(record({ key: z.string(), url: z.string() })).default([]),
});

/** Синхронизируемые таблицы: поля раздела и индексы Dexie. Порядок важен: родители раньше детей. */
export const entities = {
  folders: { fields: folderFields, indexes: 'id, parentId, updatedAt' },
  notes: { fields: noteFields, indexes: 'id, folderId, updatedAt' },
  goals: { fields: goalFields, indexes: 'id, year, updatedAt' },
  tasks: { fields: taskFields, indexes: 'id, date, goalId, seriesId, updatedAt' },
  taskOccurrences: { fields: taskOccurrenceFields, indexes: 'id, taskId, date, updatedAt' },
  habits: { fields: habitFields, indexes: 'id, updatedAt' },
  habitLogs: { fields: habitLogFields, indexes: 'id, habitId, date, updatedAt' },
  launcherItems: { fields: launcherItemFields, indexes: 'id, updatedAt' },
  launcherSets: { fields: launcherSetFields, indexes: 'id, updatedAt' },
  projects: { fields: projectFields, indexes: 'id, updatedAt' },
  metricSnapshots: { fields: metricSnapshotFields, indexes: 'id, projectId, date, updatedAt' },
  contestMarks: { fields: contestMarkFields, indexes: 'id, updatedAt' },
  settings: { fields: settingFields, indexes: 'id, &key, updatedAt' },
} as const;

export type SyncedTable = keyof typeof entities;
export const syncedTables = Object.keys(entities) as SyncedTable[];

export type BaseRecord = z.output<typeof baseRecordSchema>;
/** Поля записи без служебных. */
export type FieldsOf<K extends SyncedTable> = z.output<(typeof entities)[K]['fields']>;
/** То, что передают в `create`: поля со значением по умолчанию можно пропустить. */
export type InputOf<K extends SyncedTable> = z.input<(typeof entities)[K]['fields']>;
export type RecordOf<K extends SyncedTable> = BaseRecord & FieldsOf<K>;

export type SwatchName = z.output<typeof swatch>;
export type JsonValue = z.output<typeof json>;
export type Recurrence = z.output<typeof recurrenceSchema>;
export type Folder = RecordOf<'folders'>;
export type Note = RecordOf<'notes'>;
export type Task = RecordOf<'tasks'>;
export type TaskOccurrence = RecordOf<'taskOccurrences'>;
export type Habit = RecordOf<'habits'>;
export type HabitLog = RecordOf<'habitLogs'>;
export type Goal = RecordOf<'goals'>;
export type LauncherItem = RecordOf<'launcherItems'>;
export type LauncherSet = RecordOf<'launcherSets'>;
export type Project = RecordOf<'projects'>;
export type MetricSnapshot = RecordOf<'metricSnapshots'>;
export type ContestMark = RecordOf<'contestMarks'>;
export type SettingRecord = RecordOf<'settings'>;

/** Версия записи. Больший `updatedAt` побеждает, при равенстве больший `deviceId`. */
export interface Version {
  updatedAt: number;
  deviceId: string;
}

/** Одна строка на запись: в очередь уходит последнее состояние, а не каждая правка. */
export interface OutboxRow extends Version {
  /** `<таблица>:<id>` */
  key: string;
  table: SyncedTable;
  recordId: string;
  /** Версия, которую сервер уже знает. `null` у новой записи. Нужна, чтобы отличить конфликт от эха. */
  base: Version | null;
  queuedAt: number;
  attempts: number;
  /** Когда сервер отклонил запись в последний раз. `null`: ошибок не было. */
  failedAt: number | null;
  lastError: string | null;
}

/**
 * Запись с сервера, которую эта версия приложения не понимает: незнакомое значение или таблица.
 * Лежит целиком и ждёт обновления приложения, поэтому синхронизация может двигать курсор дальше.
 */
export interface QuarantineRow {
  /** `<таблица>:<id>` */
  key: string;
  table: string;
  raw: unknown;
  error: string;
  receivedAt: number;
}

export interface KeyValueRow {
  key: string;
  value: JsonValue;
}

/** Кеш раздела: ответ источника целиком и время, когда он получен. */
export interface CacheRow {
  key: string;
  fetchedAt: number;
  data: JsonValue;
}
