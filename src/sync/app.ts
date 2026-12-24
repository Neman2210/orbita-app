import { getSetting, setSetting, store } from '@/data';
import { getPlatform } from '@/platform';
import { projectSetting } from './project';
import { createRuntime } from './runtime';
import { createVault } from './vault';

/** Синхронизация этого окна. Клиент Supabase загружается, только когда проект подключают или он уже подключён. */
export const runtime = createRuntime({
  store,
  loadProject: () => getSetting(projectSetting),
  saveProject: (project) => setSetting(projectSetting, project),
  connect: async (project, isKept) => {
    const { connectSupabase } = await import('./supabase');
    return connectSupabase(project, createVault(getPlatform().secrets, isKept));
  },
});

const eraseEvery = 10 * 60_000;

export async function startSync(): Promise<void> {
  const erase = () =>
    store.eraseDeletedNotes().catch(() => console.error('Не получилось стереть текст удалённых заметок'));
  setInterval(() => void erase(), eraseEvery);
  await Promise.all([erase(), runtime.start()]);
}
