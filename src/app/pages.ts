import type { FeatureId } from './feature';
import { preload, withParts } from './lazy';
import { features, gridWidgets, settingsSections } from './registry';

const parts: Partial<Record<FeatureId, (() => Promise<void>)[]>> = {
  today: gridWidgets.map((widget) => () => preload(widget.load)),
  settings: settingsSections.map((section) => () => preload(section.load)),
};

export const pages = features.map(({ id, path, page }) => ({ id, path, load: withParts(page, parts[id] ?? []) }));

/** Раздел из адреса готов до первого рендера, поэтому приложение открывается сразу целиком. */
export function preloadPage(pathname: string): Promise<void> {
  const page = pages.find(({ path }) => pathname === path || pathname.startsWith(`${path}/`)) ?? pages[0];
  return page ? preload(page.load) : Promise.resolve();
}
