import { join } from 'node:path';
import { app, Menu, nativeImage, Tray, type MenuItemConstructorOptions } from 'electron';
import { getAutostart, setAutostart } from './autostart.ts';
import { chooseCloseToTray, initClosing, staysInTray } from './closing.ts';
import { hidden } from './env.ts';

let tray: Tray | undefined;

export function trayMenu(showWindow: () => void, refresh: () => void): MenuItemConstructorOptions[] {
  return [
    { label: 'Открыть «Орбиту»', click: showWindow },
    { type: 'separator' },
    {
      label: 'Оставаться в трее при закрытии окна',
      type: 'checkbox',
      checked: staysInTray(),
      click: ({ checked }) => void chooseCloseToTray(checked),
    },
    {
      label: 'Запускать вместе с Windows',
      type: 'checkbox',
      checked: getAutostart(),
      enabled: app.isPackaged,
      click: ({ checked }) => {
        setAutostart(checked);
        refresh();
      },
    },
    { type: 'separator' },
    // Обычный выход: страницы закрываются как всегда и успевают сохранить набранное.
    { label: 'Выйти', click: () => app.quit() },
  ];
}

/** Значок рядом с часами. В автотестах его нет, остальное работает так же. */
export async function initTray(showWindow: () => void): Promise<void> {
  const refresh = () => tray?.setContextMenu(Menu.buildFromTemplate(trayMenu(showWindow, refresh)));
  await initClosing(refresh);
  if (hidden) return;
  const icon = nativeImage.createFromPath(join(__dirname, '..', 'dist', 'icons', 'icon-192.png'));
  tray = new Tray(icon.resize({ width: 32, height: 32, quality: 'best' }));
  tray.setToolTip('Орбита');
  tray.on('click', showWindow);
  // Автозапуск меняют и в настройках приложения, поэтому галочки сверяются перед показом меню.
  tray.on('right-click', () => {
    refresh();
    tray?.popUpContextMenu();
  });
  refresh();
}
