import { useCallback, useEffect, useState } from 'react';
import { showToast, Toggle } from '@/design';
import { getPlatform } from '@/platform';
import styles from './launcher.module.css';

interface State {
  autostart: boolean;
  /** `null`: ещё не выбрано, приложение спросит при первом закрытии. */
  closeToTray: boolean | null;
}

/** Настройки приложения Windows. Хранит их main, те же переключатели есть в меню трея. */
export default function DesktopSection() {
  const { desktop } = getPlatform();
  const [state, setState] = useState<State>();

  const reload = useCallback(async () => {
    if (!desktop) return;
    const [autostart, closeToTray] = await Promise.all([
      desktop.getAutostart().catch(() => false),
      desktop.getCloseToTray().catch(() => null),
    ]);
    setState({ autostart, closeToTray });
  }, [desktop]);

  useEffect(() => {
    const refresh = () => void reload();
    refresh();
    // В трее могли переключить то же самое.
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [reload]);

  const change = async (save: Promise<void> | undefined, problem: string) => {
    try {
      await save;
    } catch {
      showToast({ text: problem, tone: 'danger' });
    }
    await reload();
  };

  return (
    <div className={styles.form}>
      <Toggle
        label="Запускать вместе с Windows"
        hint="«Орбита» откроется в трее, без окна"
        checked={state?.autostart ?? false}
        disabled={!state}
        onChange={(enabled) =>
          void change(desktop?.setAutostart(enabled), 'Автозапуск включается только в установленном приложении.')
        }
      />
      <Toggle
        label="Оставаться в трее"
        hint={
          state?.closeToTray === null
            ? 'Когда закрываешь окно. Пока не выбрано: приложение спросит при первом закрытии'
            : 'Когда закрываешь окно. Выйти совсем можно в меню значка рядом с часами'
        }
        checked={state?.closeToTray ?? false}
        disabled={!state}
        onChange={(enabled) =>
          void change(desktop?.setCloseToTray(enabled), 'Выбор действует, но сохранить его не получилось.')
        }
      />
    </div>
  );
}
