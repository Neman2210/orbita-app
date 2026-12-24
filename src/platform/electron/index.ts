import type { OrbitaBridge } from '../../../electron/shared/bridge.ts';
import type { HttpRequest, Platform } from '../types';

/** Тонкая обёртка: вся работа в main, сюда приходит только узкий мост из preload. */
/** Отмену нельзя передать через мост, поэтому запрос получает id, а сигнал превращается в вызов cancel. */
async function request(http: OrbitaBridge['http'], { signal, ...input }: HttpRequest) {
  const cancelled = { ok: false, reason: 'cancelled', message: 'Запрос отменён.' } as const;
  if (signal?.aborted) return cancelled;
  const id = crypto.randomUUID();
  const cancel = () => void http.cancel(id);
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    return await http.request(id, input);
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
}

export const createElectronPlatform = (bridge: OrbitaBridge): Platform => ({
  kind: 'electron',
  secrets: bridge.secrets,
  campus: { available: true, ...bridge.campus },
  http: { available: true, request: (input) => request(bridge.http, input) },
  desktop: bridge.desktop,
  speech: { kind: 'system', openTyping: () => bridge.speech.openTyping() },
  openTarget: (target) =>
    target.kind === 'url' ? bridge.launcher.openUrl(target.url) : bridge.launcher.openItem(target.id),
  getAppVersion: bridge.getAppVersion,
  openSection: bridge.openSection,
  onOpenSection: bridge.onOpenSection,
});
