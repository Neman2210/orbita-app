import { join } from 'node:path';
import { app, Menu, nativeImage, Tray, type MenuItemConstructorOptions } from 'electron';
import { getAutostart, setAutostart } from './autostart.ts';
import { chooseCloseToTray, initClosing, setTrayReady, staysInTray } from './closing.ts';
import { hidden } from './env.ts';

let tray: Tray | undefined;

/** Пункт «Скрыть виджеты». Есть, только пока на рабочем столе есть что прятать. */
let widgetsItem: { hidden: boolean; toggle: () => void } | null = null;
let refreshTray: () => void = () => undefined;
export function setWidgetsItem(next: typeof widgetsItem): void {
  const changed = next?.hidden !== widgetsItem?.hidden;
  widgetsItem = next;
  if (changed) refreshTray();
}

export function trayMenu(showWindow: (path?: string) => void, refresh: () => void): MenuItemConstructorOptions[] {
  return [
    { label: 'Открыть «Орбиту»', click: () => showWindow() },
    { label: 'Виджеты на рабочем столе', click: () => showWindow('/settings#desktop-widgets') },
    ...(widgetsItem ? [{ label: widgetsItem.hidden ? 'Показать виджеты' : 'Скрыть виджеты', click: widgetsItem.toggle }] : []),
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

/**
 * Значок рядом с часами. В автотестах его нет, остальное работает так же.
 * `false`: Windows значок не дала. Тогда крестик закрывает приложение, а окно показывается сразу.
 */
export async function initTray(showWindow: (path?: string) => void): Promise<boolean> {
  const refresh = () => tray?.setContextMenu(Menu.buildFromTemplate(trayMenu(showWindow, refresh)));
  refreshTray = refresh;
  await initClosing(refresh);
  if (hidden) return true;
  try {
    addIcon(showWindow, refresh);
    setTrayReady(true);
    return true;
  } catch {
    console.error('Не удалось показать значок в трее');
    tray?.destroy();
    tray = undefined;
    return false;
  }
}

function addIcon(showWindow: (path?: string) => void, refresh: () => void): void {
  const icon = nativeImage.createFromPath(join(__dirname, '..', 'dist', 'icons', 'icon-192.png'));
  tray = new Tray(icon.resize({ width: 32, height: 32, quality: 'best' }));
  tray.setToolTip('Орбита');
  tray.on('click', () => showWindow());
  // Автозапуск меняют и в настройках приложения, поэтому галочки сверяются перед показом меню.
  tray.on('right-click', () => {
    refresh();
    tray?.popUpContextMenu();
  });
  refresh();
}
