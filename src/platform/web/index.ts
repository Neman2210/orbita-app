import type { Platform } from '../types';

const memory = new Map<string, string>();

const noCampus = {
  ok: false,
  reason: 'unsupported',
  message: 'Кампус доступен в приложении для ПК и iPhone.',
} as const;

/** Браузер: разработка, автотесты и просмотр. */
export const webPlatform: Platform = {
  kind: 'web',
  desktop: null,
  secrets: {
    isPersistent: () => Promise.resolve(false),
    get: (key) => Promise.resolve(memory.get(key) ?? null),
    set: (key, value) => Promise.resolve(void memory.set(key, value)),
    delete: (key) => Promise.resolve(void memory.delete(key)),
  },
  campus: {
    available: false,
    openLogin: () => Promise.resolve(noCampus),
    get: () => Promise.resolve(noCampus),
    logout: () => Promise.resolve({ ok: true }),
  },
  http: {
    available: false,
    request: () =>
      Promise.resolve({
        ok: false,
        reason: 'unsupported',
        message: 'Поиск по сайтам работает в приложении для ПК и iPhone.',
      }),
  },
  openTarget(target) {
    if (!target.url) {
      return Promise.resolve({
        ok: false,
        reason: 'unsupported',
        message: 'Программы запускаются из приложения для ПК.',
      });
    }
    window.open(target.url, '_blank', 'noopener,noreferrer');
    return Promise.resolve({ ok: true });
  },
  getAppVersion: () => Promise.resolve(__APP_VERSION__),
  openSection: (path) => Promise.resolve(void window.open(path, '_blank', 'noopener')),
  onOpenSection: () => () => undefined,
};
