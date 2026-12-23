import { lazy, type ComponentType } from 'react';
import type { Lazy } from './feature';

const loaded = new Map<unknown, unknown>();
const components = new Map<unknown, unknown>();

/** Загружает компонент заранее. Ошибка проявится при показе, в границе ошибок. */
export async function preload<P>(load: Lazy<P>): Promise<void> {
  try {
    loaded.set(load, (await load()).default);
  } catch {
    // Останется ленивым: при показе загрузка повторится.
  }
}

/** Один компонент на загрузчик: повторный рендер не создаёт новый и не теряет состояние. */
export function lazyComponent<P extends object>(load: Lazy<P>): ComponentType<P> {
  if (!components.has(load)) components.set(load, loaded.get(load) ?? lazy(load));
  // По ключу `load` лежит компонент именно этого загрузчика.
  return components.get(load) as ComponentType<P>;
}

/**
 * Страница вместе с её частями. React придерживает каждый вложенный Suspense на 300 мс,
 * поэтому виджеты и секции должны быть готовы к первому показу страницы.
 */
export const withParts =
  (page: Lazy, parts: readonly (() => Promise<void>)[]): Lazy =>
  async () => {
    const [module] = await Promise.all([page(), ...parts.map((part) => part())]);
    return module;
  };
