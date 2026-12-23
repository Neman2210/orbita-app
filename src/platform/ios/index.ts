import { App } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import type { ActionResult, Platform } from '../types';

const later: ActionResult = {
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
    fetchPage: () => Promise.resolve({ status: 'error', message: 'Кампус на iPhone ещё не подключён.' }),
    logout: () => Promise.resolve(later),
  },
  async openTarget(target) {
    if (!target.url || !/^https?:\/\//.test(target.url)) return later;
    await Browser.open({ url: target.url });
    return { ok: true };
  },
  getAppVersion: async () => (await App.getInfo()).version,
};
