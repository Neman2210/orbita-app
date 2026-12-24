import {
  atomically, byOrder, orderBetween, RecordDeletedError, RecordOutdatedError, repos, type InputOf, type Project,
} from '@/data';
import { showToast } from '@/design';

export type ProjectFields = Pick<InputOf<'projects'>, 'title' | 'description' | 'status' | 'color' | 'links' | 'sources'>;

/** Ошибка записи видна владельцу. `null`: не получилось. */
export async function attempt<T>(action: () => Promise<T>): Promise<T | null> {
  try {
    return await action();
  } catch (error) {
    if (error instanceof RecordDeletedError) {
      showToast({ tone: 'danger', text: 'Этот проект уже удалили на другом устройстве' });
    } else if (error instanceof RecordOutdatedError) {
      showToast({ tone: 'danger', text: 'Проект изменён в новой версии. Обнови приложение' });
    } else {
      showToast({ tone: 'danger', text: 'Не получилось сохранить. Попробуй ещё раз' });
      console.error(error);
    }
    return null;
  }
}

export const listProjects = (): Promise<Project[]> => repos.projects.list({ sort: byOrder });

export async function createProject(fields: ProjectFields): Promise<Project> {
  const last = (await listProjects()).at(-1);
  return repos.projects.create({ ...fields, order: orderBetween(last?.order, undefined) });
}

/** Меняет местами с соседом. `by`: -1 выше, 1 ниже. */
export async function moveProject(id: string, by: -1 | 1): Promise<void> {
  await atomically(async () => {
    const all = await listProjects();
    const from = all.findIndex((project) => project.id === id);
    const [moved, other] = [all[from], all[from + by]];
    if (!moved || !other) return;
    const beyond = all[from + 2 * by];
    const order = by < 0 ? orderBetween(beyond?.order, other.order) : orderBetween(other.order, beyond?.order);
    if (order !== other.order && order !== beyond?.order) {
      await repos.projects.update(id, { order });
      return;
    }
    // Два проекта, созданных на разных устройствах, могли получить одно место: расставляем заново.
    all.splice(from, 1);
    all.splice(from + by, 0, moved);
    for (const [index, project] of all.entries()) await repos.projects.update(project.id, { order: index * 1024 });
  });
}

/** Удаляет проект вместе с историей цифр. Возвращает отмену: она вернёт ровно то, что удалено сейчас. */
export async function removeProject(id: string): Promise<() => Promise<void>> {
  const removed = await atomically(async () => {
    const snapshots = await repos.metricSnapshots.list({ where: { field: 'projectId', equals: id } });
    await repos.projects.softDelete(id);
    for (const snapshot of snapshots) await repos.metricSnapshots.softDelete(snapshot.id);
    return snapshots.map((snapshot) => snapshot.id);
  });
  return () =>
    atomically(async () => {
      await repos.projects.restore(id);
      for (const snapshot of removed) await repos.metricSnapshots.restore(snapshot);
    });
}
