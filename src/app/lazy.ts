import { lazy, type ComponentType } from 'react';
import type { Lazy } from './feature';

const loaded = new Map<Lazy, ComponentType>();
const components = new Map<Lazy, ComponentType>();

/** Загружает компонент заранее. Ошибка проявится при показе, в границе ошибок. */
export async function preload(load: Lazy): Promise<void> {
  try {
    loaded.set(load, (await load()).default);
  } catch {
    // Останется ленивым: при показе загрузка повторится.
  }
}

/** Один компонент на загрузчик: повторный рендер не создаёт новый и не теряет состояние. */
export function lazyComponent(load: Lazy): ComponentType {
  let component = components.get(load);
  if (!component) {
    component = loaded.get(load) ?? lazy(load);
    components.set(load, component);
  }
  return component;
}

/**
 * Страница вместе с её частями. React придерживает каждый вложенный Suspense на 300 мс,
 * поэтому виджеты и секции должны быть готовы к первому показу страницы.
 */
export const withParts =
  (page: Lazy, parts: readonly Lazy[]): Lazy =>
  async () => {
    const [module] = await Promise.all([page(), ...parts.map(preload)]);
    return module;
  };
