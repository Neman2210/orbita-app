import type { OrbitaBridge } from '../../../electron/shared/bridge.ts';
import type { Platform } from '../types';

/** Тонкая обёртка: вся работа в main, сюда приходит только узкий мост из preload. */
export const createElectronPlatform = (bridge: OrbitaBridge): Platform => ({
  kind: 'electron',
  secrets: bridge.secrets,
  campus: { available: true, ...bridge.campus },
  desktop: bridge.desktop,
  openTarget: (target) =>
    target.kind === 'url' ? bridge.launcher.openUrl(target.url) : bridge.launcher.openItem(target.id),
  getAppVersion: bridge.getAppVersion,
  openSection: bridge.openSection,
  onOpenSection: bridge.onOpenSection,
});
