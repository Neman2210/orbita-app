import { LogIn, LogOut } from 'lucide-react';
import { useState } from 'react';
import { Button, Dialog, showToast } from '@/design';
import { getPlatform } from '@/platform';
import styles from './campus.module.css';
import type { CampusPart } from './engine';
import { signIn, signOut } from './service';
import { useCampusStatus, type CampusStatus } from './state';
import { updatedAt } from './text';

const partTitles: Record<CampusPart, string> = {
  notifications: 'Уведомления',
  assignments: 'Задания',
  announcements: 'Объявления',
  observations: 'Кампус заметил',
  schedule: 'Расписание',
  grades: 'Оценки',
  attendance: 'Посещаемость',
  attendedLessons: 'Отметки занятий',
};

/** Для сверки с сайтом: какие поля не прочитались. Самих данных здесь нет. */
function Details({ parts }: Pick<CampusStatus, 'parts'>) {
  const troubled = (Object.keys(partTitles) as CampusPart[]).flatMap((part) => {
    const problems = parts[part]?.problems ?? [];
    return problems.length > 0 ? [{ part, text: problems.join(', ') }] : [];
  });
  if (troubled.length === 0) return null;
  return (
    <details className={styles.details}>
      <summary>Что не прочиталось</summary>
      <dl>
        {troubled.map(({ part, text }) => (
          <div key={part}>
            <dt>{partTitles[part]}</dt>
            <dd>{text}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

export default function SettingsSection() {
  const { available } = getPlatform().campus;
  const status = useCampusStatus();
  const [isAsking, setAsking] = useState(false);
  const [isBusy, setBusy] = useState(false);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } finally {
      setBusy(false);
    }
  };
  const leave = () =>
    run(async () => {
      const result = await signOut();
      setAsking(false);
      showToast(result.ok ? { text: 'Сессия и данные кампуса удалены с этого устройства' } : { tone: 'danger', text: result.message });
    });

  if (!available) return <p className={styles.settingsText}>На этом устройстве кампус пока недоступен. Он работает в приложении для Windows.</p>;
  if (status === undefined) return null;
  return (
    <div className={styles.settings}>
      <p className={styles.settingsText}>
        {status === null && 'Вход не выполнен.'}
        {status && (status.problem === 'expired' ? 'Сессия закончилась. ' : 'Вход выполнен на этом устройстве. ')}
        {status && (status.loadedAt === null ? 'Данных ещё нет.' : `Обновлено ${updatedAt(status.loadedAt)}.`)}
      </p>
      <div className={styles.settingsActions}>
        {(status === null || status.problem === 'expired') && (
          <Button icon={LogIn} disabled={isBusy} onClick={() => void run(signIn)}>
            Войти
          </Button>
        )}
        {status && (
          <Button variant="danger" icon={LogOut} disabled={isBusy} onClick={() => setAsking(true)}>
            Выйти из кампуса
          </Button>
        )}
      </div>
      {status && <Details parts={status.parts} />}
      <Dialog
        open={isAsking}
        onClose={() => setAsking(false)}
        title="Выйти из кампуса?"
        footer={
          <>
            <Button onClick={() => setAsking(false)}>Остаться</Button>
            <Button variant="danger" icon={LogOut} disabled={isBusy} onClick={() => void leave()}>
              Выйти
            </Button>
          </>
        }
      >
        <p>С этого устройства удалятся сессия, сохранённые данные кампуса, а также занятия и сроки в «Сегодня» и «Неделе». На сайте ничего не изменится.</p>
      </Dialog>
    </div>
  );
}
