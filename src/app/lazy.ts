import { lazy, type ComponentType } from 'react';
import type { Lazy } from './feature';

const cache = new Map<Lazy, ComponentType>();

/** Один ленивый компонент на загрузчик: повторный рендер не создаёт новый и не теряет состояние. */
export function lazyComponent(load: Lazy): ComponentType {
  let component = cache.get(load);
  if (!component) {
    component = lazy(load);
    cache.set(load, component);
  }
  return component;
}
