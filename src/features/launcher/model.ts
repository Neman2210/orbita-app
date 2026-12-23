import {
  atomically,
  byOrder,
  deriveId,
  orderBetween,
  repos,
  useLive,
  type InputOf,
  type LauncherItem,
  type LauncherSet,
} from '@/data';
import { builtinIdParts, builtinIds, type BuiltinId } from './builtin';

/** Ссылки для iPhone и веба. На ПК вместо них открывается программа. */
const builtins: Record<BuiltinId, { title: string; phoneTitle?: string; icon: string; link: string }> = {
  claude: { title: 'Claude', icon: 'sparkles', link: 'https://claude.ai/new' },
  chatgpt: { title: 'ChatGPT', icon: 'chat', link: 'https://chatgpt.com/' },
  browser: { title: 'Chrome', phoneTitle: 'Safari', icon: 'globe', link: 'https://www.google.com/' },
  telegram: { title: 'Telegram', icon: 'send', link: 'tg://' },
};

/** Ярлык для показа. У готового, который ни разу не правили, записи в базе ещё нет. */
export type Item = Pick<
  LauncherItem,
  'id' | 'title' | 'kind' | 'builtinId' | 'url' | 'iosUrl' | 'icon' | 'color' | 'order' | 'createdAt'
> & { saved: boolean };

const fresh = (builtinId: BuiltinId, index: number): Item => ({
  id: deriveId(...builtinIdParts(builtinId)),
  title: builtins[builtinId].title,
  kind: 'builtin',
  builtinId,
  url: null,
  iosUrl: null,
  icon: null,
  color: null,
  // Перед своими ярлыками, у которых порядок с нуля.
  order: (index - builtinIds.length) * 1024,
  createdAt: 0,
  saved: false,
});

/**
 * Готовые ярлыки не записываются при запуске: запись на новом устройстве оказалась бы новее
 * и после синхронизации отменила бы переименование или удаление, сделанное раньше.
 */
export function withBuiltins(records: readonly LauncherItem[]): { items: Item[]; removed: Item[] } {
  const known = new Set(records.map(({ id }) => id));
  const untouched = builtinIds.map(fresh).filter(({ id }) => !known.has(id));
  const saved = records.map((record) => ({ ...record, saved: true }));
  return {
    items: [...untouched, ...saved.filter(({ deletedAt }) => deletedAt === null)].sort(byOrder),
    removed: saved.filter(({ deletedAt, kind }) => deletedAt !== null && kind === 'builtin'),
  };
}

export const useItems = () =>
  useLive(async () => withBuiltins(await repos.launcherItems.list({ includeDeleted: true })), []);

export const useSets = () => useLive(() => repos.launcherSets.list({ sort: byOrder }), []);

/** «Браузер» на телефоне это Safari, а на ПК Chrome. Своё имя не меняется. */
export function titleOf(item: Item, onDesktop: boolean): string {
  const builtin = item.builtinId && builtins[item.builtinId];
  return builtin && !onDesktop && item.title === builtin.title ? (builtin.phoneTitle ?? item.title) : item.title;
}

export const defaultIcon = (item: Pick<Item, 'kind' | 'builtinId'>): string =>
  item.builtinId ? builtins[item.builtinId].icon : item.kind === 'url' ? 'globe' : 'app';

/** Разрешены сайты и Telegram. `javascript:`, `file:`, `ms-*:` и прочие схемы могли прийти и с другого устройства. */
export function safeLink(text: string): string | null {
  const value = text.trim();
  if (!URL.canParse(value)) return null;
  const { protocol, hostname, username, password } = new URL(value);
  if (protocol === 'tg:') return value;
  if (protocol !== 'https:' && protocol !== 'http:') return null;
  return hostname && !username && !password ? value : null;
}

/** Адрес сайта так, как его набирают: `youtube.com` тоже годится. */
export function parseSite(text: string): string | null {
  const value = text.trim();
  if (!value || /\s/.test(value)) return null;
  const link = safeLink(/^[a-z][a-z\d+.-]*:(?!\d)/i.test(value) ? value : `https://${value}`);
  if (!link || !/^https?:/i.test(link)) return null;
  const { hostname, href } = new URL(link);
  return hostname.includes('.') || hostname === 'localhost' ? href : null;
}

export function linkOf(item: Item): string | null {
  const link = item.iosUrl ?? item.url ?? (item.builtinId ? builtins[item.builtinId].link : null);
  return link === null ? null : safeLink(link);
}

export type ItemPatch = Partial<Pick<Item, 'title' | 'url' | 'iosUrl' | 'icon' | 'color' | 'order'>>;

export async function saveItem(item: Item, patch: ItemPatch): Promise<void> {
  if (item.saved) await repos.launcherItems.update(item.id, patch);
  else {
    const { title, kind, builtinId, order } = item;
    await repos.launcherItems.upsert(item.id, { title, kind, builtinId, order, ...patch });
  }
}

const nextOrder = (list: readonly { order: number }[]) => orderBetween(list.at(-1)?.order, undefined);

/** id известен заранее: по нему main уже запомнил выбранную программу. */
export async function addItem(id: string, input: Omit<InputOf<'launcherItems'>, 'order'>): Promise<void> {
  const { items } = withBuiltins(await repos.launcherItems.list({ includeDeleted: true }));
  await repos.launcherItems.upsert(id, { ...input, order: nextOrder(items) });
}

export const removeItem = (item: Item): Promise<void> =>
  atomically(async () => {
    if (!item.saved) await saveItem(item, {});
    await repos.launcherItems.softDelete(item.id);
  });

export async function restoreItem(id: string): Promise<void> {
  await repos.launcherItems.restore(id);
}

/** Какие записи поправить, чтобы `from` встал на место `to`. Обычно это одна запись. */
export function reorder<T extends { order: number }>(list: readonly T[], from: number, to: number): [T, number][] {
  const moved = list[from];
  if (!moved || from === to || to < 0 || to >= list.length) return [];
  const next = list.toSpliced(from, 1).toSpliced(to, 0, moved);
  const [before, after] = [next[to - 1]?.order, next[to + 1]?.order];
  const order = orderBetween(before, after);
  if ((before === undefined || before < order) && (after === undefined || order < after)) return [[moved, order]];
  // Два устройства дали соседям одинаковый порядок: между ними места нет.
  return next.map((entry, index) => [entry, index * 1024]);
}

export const moveItem = (items: readonly Item[], from: number, to: number): Promise<void> =>
  atomically(async () => {
    for (const [item, order] of reorder(items, from, to)) await saveItem(item, { order });
  });

export const moveSet = (sets: readonly LauncherSet[], from: number, to: number): Promise<void> =>
  atomically(async () => {
    for (const [{ id }, order] of reorder(sets, from, to)) await repos.launcherSets.update(id, { order });
  });

export async function addSet(input: Omit<InputOf<'launcherSets'>, 'order'>): Promise<void> {
  const sets = await repos.launcherSets.list({ sort: byOrder });
  await repos.launcherSets.create({ ...input, order: nextOrder(sets) });
}

/** Состав в порядке запуска. Удалённые ярлыки пропускаются и вернутся в набор, если их восстановить. */
export const itemsOf = (set: Pick<LauncherSet, 'itemIds'>, items: readonly Item[]): Item[] =>
  set.itemIds.flatMap((id) => items.find((item) => item.id === id) ?? []);
