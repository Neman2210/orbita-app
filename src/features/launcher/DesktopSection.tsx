import { useEffect, useState } from 'react';
import { showToast, Toggle } from '@/design';
import { getPlatform } from '@/platform';
import styles from './launcher.module.css';

/** Настройки приложения Windows. Поведение крестика хранит main, меняется оно в меню трея. */
export default function DesktopSection() {
  const { desktop } = getPlatform();
  const [autostart, setAutostart] = useState<boolean>();

  useEffect(() => {
    let ignore = false;
    void desktop
      ?.getAutostart()
      .catch(() => false)
      .then((value) => {
        if (!ignore) setAutostart(value);
      });
    return () => {
      ignore = true;
    };
  }, [desktop]);

  const change = async (enabled: boolean) => {
    if (!desktop) return;
    try {
      await desktop.setAutostart(enabled);
      setAutostart(await desktop.getAutostart());
    } catch {
      showToast({ text: 'Автозапуск включается только в установленном приложении.', tone: 'danger' });
    }
  };

  return (
    <div className={styles.form}>
      <Toggle
        label="Запускать вместе с Windows"
        hint="«Орбита» откроется в трее, без окна"
        checked={autostart ?? false}
        disabled={autostart === undefined}
        onChange={(enabled) => void change(enabled)}
      />
      <p className={styles.hint}>
        Когда закрываешь окно, «Орбита» может остаться в трее или выйти. При первом закрытии она спросит, а потом выбор
        меняется в меню значка рядом с часами, там же есть «Выйти».
      </p>
    </div>
  );
}
