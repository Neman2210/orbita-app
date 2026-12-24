import { createCache } from './cache';
import { createExternalEvents } from './externalEvents';
import { createSettings } from './settings';
import { createDataStore } from './store';

/** Хранилище приложения. Разделы работают через `repos`, `useLive`, `useSetting`. */
export const store = createDataStore();
export const { repos, atomically, retryQuarantine } = store;
export const { getSetting, setSetting, updateSetting, useSetting } = createSettings(store);
/** Ответы кампуса: `assignments`, `grades`, `announcements`, `notifications`. */
export const campusCache = createCache(store.db.campusCache);
/** Найденные конкурсы, даты первой находки, состояние источников. */
export const contestCache = createCache(store.db.contestCache);
export const { externalEvents, useExternalEvents } = createExternalEvents(store.db);

export { withoutErasedText } from './erase';
export type { ExternalEventQuery } from './externalEvents';
export { contestMarkId, deriveId, habitLogId, metricSnapshotId, newId, taskOccurrenceId } from './ids';
export { useLive, watch } from './live';
export { byOrder, orderBetween } from './order';
export { RecordDeletedError, RecordNotFoundError, RecordOutdatedError, type ListQuery } from './repository';
export * from './schema';
export { defineSetting, type SettingDefinition } from './settings';
export { z } from './zod';
