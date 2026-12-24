import { join } from 'node:path';
import { app, dialog, type BrowserWindow } from 'electron';
import { z } from 'zod';
import { hidden } from './env.ts';
import { createJsonFile, type JsonFile } from './jsonFile.ts';

/** `null`: владелец ещё не выбирал, спросим при первом закрытии окна. */
const schema = z.object({ closeToTray: z.boolean().nullable() });
type Closing = z.output<typeof schema>;

let file: JsonFile<Closing> | undefined;
const store = () => (file ??= createJsonFile(join(app.getPath('userData'), 'desktop.json'), schema, { closeToTray: null }));

let closeToTray: boolean | null = null;
let changed: () => void = () => undefined;
/** Настоящий выход: из меню трея, при завершении Windows, при обновлении. */
let quitting = false;
let asking = false;

/** `null`: ещё не выбрано. */
export const getCloseToTray = (): boolean | null => closeToTray;
/** Нет значка, значит спрятанное окно было бы не вернуть. В автотестах значка нет намеренно. */
let trayReady = hidden;
export const setTrayReady = (ready: boolean): void => void (trayReady = ready);

export const staysInTray = (): boolean => closeToTray === true;

export async function setCloseToTray(value: boolean): Promise<void> {
  closeToTray = value;
  changed();
  await store().update(() => ({ closeToTray: value }));
}

/** До перезапуска выбор действует, даже если записать его не удалось. */
export const chooseCloseToTray = (value: boolean): Promise<void> =>
  setCloseToTray(value).catch(() => console.error('Не удалось сохранить поведение при закрытии окна'));

export async function initClosing(onChange: () => void): Promise<void> {
  changed = onChange;
  app.on('before-quit', () => (quitting = true));
  closeToTray = await store()
    .read()
    .then((saved) => saved.closeToTray, () => null);
}

async function ask(window: BrowserWindow): Promise<void> {
  if (asking) return;
  asking = true;
  const { response } = await dialog
    .showMessageBox(window, {
      type: 'question',
      title: 'Орбита',
      message: 'Что делать, когда закрываешь окно?',
      detail:
        '«Орбита» может остаться в трее, рядом с часами, и открываться оттуда сразу. ' +
        'Выбор запомнится. Изменить его можно в настройках или в меню значка в трее.',
      buttons: ['Оставлять в трее', 'Выходить из приложения', 'Отмена'],
      defaultId: 0,
      cancelId: 2,
      noLink: true,
    })
    .finally(() => (asking = false));
  if (response === 2) return;
  await chooseCloseToTray(response === 0);
  if (response === 0) window.hide();
  else app.quit();
}

/** Крестик прячет окно, закрывает приложение или спрашивает, что делать. */
export function watchClosing(window: BrowserWindow): void {
  // Именно session-end: после query-session-end выключение Windows ещё могут отменить.
  window.on('session-end', () => (quitting = true));
  // Страница не дала закрыть окно: выход отменён, и крестик снова работает как настроено.
  window.webContents.on('will-prevent-unload', () => (quitting = false));
  window.on('close', (event) => {
    if (quitting || !trayReady) return;
    if (closeToTray === null && !hidden) {
      event.preventDefault();
      void ask(window);
    } else if (closeToTray) {
      event.preventDefault();
      window.hide();
    }
  });
}
