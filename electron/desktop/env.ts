import { app } from 'electron';

/** Автотесты: окно невидимое, программы владельца, автозапуск и значок в трее не трогаем. */
export const hidden = !app.isPackaged && process.env.ORBITA_HIDDEN === '1';

/** Имя для Windows: панель задач, уведомления, запись автозапуска. То же в electron-builder.yml и installer.nsh. */
export const windowsAppId = 'app.orbita.desktop';

/** С этим аргументом Windows запускает приложение при входе: сразу в трей, без окна. */
export const autostartFlag = '--autostart';
