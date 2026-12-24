import { useEffect, useState } from 'react';
import { getPlatform, type PlatformKind } from '@/platform';
import styles from './settings.module.css';

const platformTitles: Record<PlatformKind, string> = {
  electron: 'Windows',
  ios: 'iPhone',
  web: 'Браузер',
};

export default function AboutSection() {
  const platform = getPlatform();
  const [version, setVersion] = useState('');

  useEffect(() => {
    let ignore = false;
    void platform.getAppVersion().then((value) => {
      if (!ignore) setVersion(value);
    });
    return () => {
      ignore = true;
    };
  }, [platform]);

  return (
    <dl className={styles.about}>
      <dt>Версия</dt>
      <dd>{version}</dd>
      <dt>Устройство</dt>
      <dd>{platformTitles[platform.kind]}</dd>
      <dt>Данные</dt>
      <dd>Хранятся на этом устройстве, работают без сети. После входа в синхронизацию копия есть и на вашем сервере</dd>
    </dl>
  );
}
