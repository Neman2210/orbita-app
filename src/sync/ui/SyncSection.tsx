import { CircleHelp, LogOut, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { useSetting } from '@/data';
import { Button, Dialog } from '@/design';
import { cx } from '@/lib/cx';
import { runtime } from '../app';
import { projectSetting } from '../project';
import { describeStatus } from '../status';
import { SignInForm } from './SignInForm';
import styles from './sync.module.css';
import { useSyncStatus } from './useSyncStatus';

function Setup() {
  const [isOpen, setOpen] = useState(false);
  return (
    <div>
      <Button size="sm" icon={CircleHelp} aria-expanded={isOpen} onClick={() => setOpen(!isOpen)}>
        Как подключить
      </Button>
      <ol hidden={!isOpen} className={styles.steps}>
        <li>На supabase.com создай бесплатный проект.</li>
        <li>В «SQL Editor» выполни файл миграции «Орбиты» из папки supabase/migrations.</li>
        <li>В «Authentication» добавь пользователя: почта и пароль. Там же выключи регистрацию новых.</li>
        <li>Скопируй сюда адрес проекта и публичный ключ (publishable). Секретный ключ не нужен.</li>
      </ol>
    </div>
  );
}

export default function SyncSection() {
  const status = useSyncStatus();
  const [project] = useSetting(projectSetting);
  const [isLeaving, setLeaving] = useState(false);
  const [isBusy, setBusy] = useState(false);
  if (!status || project === undefined) return null;

  const { tone, title, notes } = describeStatus(status);
  const { session, isPersistent, isRunning } = status.runtime;
  const unsent = status.queue.waiting + status.queue.rejected;
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={styles.section}>
      <div role="status" className={styles.status}>
        <span className={cx(styles.dot, styles[tone])} aria-hidden />
        <h3>{title}</h3>
        {notes.map((note) => (
          <p key={note}>{note}</p>
        ))}
      </div>

      {session === 'out' && (
        <>
          {!status.account && (
            <p className={styles.text}>
              Заметки, планы, цели и настройки будут одинаковыми на ПК и телефоне. Нужен свой бесплатный проект Supabase. После входа
              данные этого устройства объединятся с теми, что уже есть в учётной записи.
            </p>
          )}
          {!project && <Setup />}
          <SignInForm project={project} email={status.account?.email ?? ''} />
        </>
      )}

      {session === 'in' && (
        <>
          <p className={styles.text}>
            Вход: {status.account?.email}.{' '}
            {isPersistent
              ? 'Он сохранён в защищённом хранилище устройства.'
              : 'На этом устройстве его негде надёжно хранить, поэтому после перезапуска приложения нужно войти снова.'}
          </p>
          <div className={styles.actions}>
            <Button icon={RefreshCw} disabled={isBusy || isRunning} onClick={() => void run(() => runtime.syncNow())}>
              Синхронизировать
            </Button>
            <Button variant="ghost" icon={LogOut} disabled={isBusy} onClick={() => setLeaving(true)}>
              Выйти
            </Button>
          </div>
        </>
      )}

      <Dialog
        open={isLeaving}
        onClose={() => setLeaving(false)}
        title="Выйти из синхронизации?"
        footer={
          <>
            <Button onClick={() => setLeaving(false)}>Остаться</Button>
            <Button
              variant="danger"
              icon={LogOut}
              disabled={isBusy}
              onClick={() => void run(() => runtime.signOut()).then(() => setLeaving(false))}
            >
              Выйти
            </Button>
          </>
        }
      >
        <p>
          Данные останутся и на устройстве, и на сервере.{' '}
          {unsent > 0 ? 'Не всё успело отправиться: оставшееся уйдёт после следующего входа.' : 'Новые правки уйдут после следующего входа.'}
        </p>
      </Dialog>
    </div>
  );
}
