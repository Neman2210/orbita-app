import { createCampusCache } from './campusCache';
import { createCampusEvents } from './campusEvents';
import { createSettings } from './settings';
import { createDataStore } from './store';

/** Хранилище приложения. Разделы работают через `repos`, `useLive`, `useSetting`. */
export const store = createDataStore();
export const { repos, atomically, retryQuarantine } = store;
export const { getSetting, setSetting, updateSetting, useSetting } = createSettings(store);
export const campusCache = createCampusCache(store.db);
export const { campusEvents, useCampusEvents } = createCampusEvents(store.db);

export type { CampusEventQuery } from './campusEvents';
export { deriveId, habitLogId, metricSnapshotId, newId, taskOccurrenceId } from './ids';
export { useLive } from './live';
export { byOrder, orderBetween } from './order';
export { RecordDeletedError, RecordNotFoundError, type ListQuery } from './repository';
export * from './schema';
export { defineSetting, type SettingDefinition } from './settings';
export { z } from './zod';
