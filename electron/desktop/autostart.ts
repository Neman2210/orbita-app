import { app } from 'electron';
import { autostartFlag, hidden, windowsAppId } from './env.ts';

/** Автотест не должен менять автозапуск Windows: вместо реестра переменная. */
let pretended = false;

export function getAutostart(): boolean {
  if (hidden) return pretended;
  if (!app.isPackaged) return false;
  const { openAtLogin, launchItems } = app.getLoginItemSettings({ args: [autostartFlag] });
  // Владелец мог выключить программу в диспетчере задач: запись есть, но Windows её не запускает.
  return openAtLogin && !launchItems.some(({ name, enabled }) => name === windowsAppId && !enabled);
}

export function setAutostart(enabled: boolean): void {
  if (hidden) {
    pretended = enabled;
    return;
  }
  // Иначе в автозапуск попал бы electron.exe из папки разработки.
  if (!app.isPackaged) throw new Error('Автозапуск работает в установленном приложении');
  app.setLoginItemSettings({ openAtLogin: enabled, enabled, name: windowsAppId, args: [autostartFlag] });
}
