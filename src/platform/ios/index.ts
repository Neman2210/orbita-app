import { App } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import type { Failure, Platform } from '../types';

const later: Failure = {
  ok: false,
  reason: 'not-implemented',
  message: 'Эта возможность iPhone ещё не подключена.',
};

/** Заготовка. Keychain, запуск приложений и кампус добавляют задачи ios и campus. */
export const iosPlatform: Platform = {
  kind: 'ios',
  desktop: null,
  secrets: {
    isPersistent: () => Promise.resolve(false),
    get: () => Promise.resolve(null),
    set: () => Promise.reject(new Error('Keychain ещё не подключён')),
    delete: () => Promise.resolve(),
  },
  campus: {
    available: false,
    openLogin: () => Promise.resolve(later),
    get: () => Promise.resolve(later),
    logout: () => Promise.resolve(later),
  },
  // Нативный запрос добавит задача ios. Требования те же, что в electron/http/client.ts.
  http: { available: false, request: () => Promise.resolve(later) },
  async openTarget(target) {
    if (!target.url || !/^https?:\/\//.test(target.url)) return later;
    await Browser.open({ url: target.url });
    return { ok: true };
  },
  // Виджеты WidgetKit открывают приложение ссылкой, её разбор добавит задача ios-widgets.
  openSection: () => Promise.resolve(),
  onOpenSection: () => () => undefined,
  getAppVersion: async () => (await App.getInfo()).version,
};
