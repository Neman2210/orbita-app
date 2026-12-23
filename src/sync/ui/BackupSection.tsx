import { Download, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { store, type SyncedTable } from '@/data';
import { Button, Dialog, showToast, Toggle } from '@/design';
import { formatDateTime } from '@/lib/date';
import { importBackup, previewBackup, readBackup, type Backup, type TablePreview } from '../backup';
import { downloadBackup } from '../download';
import { plural } from '../plural';
import styles from './sync.module.css';

const maxFileBytes = 100_000_000;

const titles: Record<SyncedTable, string> = {
  folders: 'Папки',
  notes: 'Заметки',
  goals: 'Цели',
  tasks: 'Дела',
  taskOccurrences: 'Отметки повторов',
  habits: 'Привычки',
  habitLogs: 'Отметки привычек',
  launcherItems: 'Ярлыки',
  launcherSets: 'Наборы ярлыков',
  projects: 'Проекты',
  metricSnapshots: 'Цифры проектов',
  contestMarks: 'Отметки конкурсов',
  settings: 'Настройки',
};

function describe({ added, updated, same, kept, deleted, gone }: TablePreview): string {
  const parts = [
    added && `${added} ${plural(added, 'новая', 'новые', 'новых')}`,
    updated && `${updated} ${plural(updated, 'обновится', 'обновятся', 'обновятся')}`,
    kept && `${kept} здесь новее`,
    deleted && `${deleted} ${plural(deleted, 'удалена', 'удалены', 'удалено')} здесь позже`,
    same + gone && `${same + gone} без изменений`,
  ];
  return parts.filter(Boolean).join(', ');
}

interface Opened {
  backup: Backup;
  preview: TablePreview[];
}

function ImportDialog({ opened: { backup, preview }, onClose }: { opened: Opened; onClose: () => void }) {
  const [reviveDeleted, setRevive] = useState(false);
  const [isBusy, setBusy] = useState(false);
  const sum = (field: 'added' | 'updated' | 'deleted' | 'gone') => preview.reduce((total, row) => total + row[field], 0);
  const deleted = sum('deleted');
  const isUseless = sum('added') + sum('updated') + sum('gone') + (reviveDeleted ? deleted : 0) === 0;

  const run = async () => {
    setBusy(true);
    try {
      await importBackup(store, backup, { reviveDeleted });
      showToast({ text: 'Копия восстановлена' });
      onClose();
    } catch {
      showToast({ tone: 'danger', text: 'Не получилось восстановить копию. Данные на устройстве не изменились.' });
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      title="Восстановить из копии"
      onClose={() => {
        if (!isBusy) onClose();
      }}
      footer={
        <>
          <Button disabled={isBusy} onClick={onClose}>
            Отмена
          </Button>
          <Button variant="primary" disabled={isBusy || isUseless} onClick={() => void run()}>
            Восстановить
          </Button>
        </>
      }
    >
      <div className={styles.dialog}>
        <p>Копия от {formatDateTime(backup.createdAt)}. Правки, которые новее копии, останутся как есть.</p>
        {preview.length === 0 ? (
          <p>В копии нет записей.</p>
        ) : (
          <table className={styles.preview}>
            <caption className="visually-hidden">Что изменится</caption>
            <tbody>
              {preview.map((row) => (
                <tr key={row.table}>
                  <th scope="row">{titles[row.table]}</th>
                  <td>{describe(row)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {backup.unknown > 0 && (
          <p className={styles.error}>
            Не прочитано: {backup.unknown}. Эти записи повреждены или сделаны более новой версией, они не восстановятся.
          </p>
        )}
        {deleted > 0 && (
          <Toggle
            label="Вернуть удалённое"
            hint={`${deleted} ${plural(deleted, 'запись', 'записи', 'записей')} из копии здесь потом удалили`}
            checked={reviveDeleted}
            onChange={setRevive}
          />
        )}
      </div>
    </Dialog>
  );
}

export default function BackupSection() {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [opened, setOpened] = useState<Opened | null>(null);
  const [isBusy, setBusy] = useState(false);

  const open = async (file: File) => {
    setError(file.size > maxFileBytes ? 'Файл больше 100 МБ, это не копия «Орбиты».' : null);
    if (file.size > maxFileBytes) return;
    setBusy(true);
    try {
      const result = readBackup(await file.text());
      if (result.ok) setOpened({ backup: result.backup, preview: await previewBackup(store, result.backup) });
      else setError(result.message);
    } catch {
      setError('Не получилось прочитать файл.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={styles.section}>
      <p className={styles.text}>
        Один файл со всеми заметками, планами, целями и настройками. Работает без сети и без учётной записи. Файл не зашифрован: храни
        его там, где не прочитают другие. Входы, ключи и данные кампуса в него не попадают.
      </p>
      <div className={styles.actions}>
        <Button icon={Download} disabled={isBusy} onClick={() => void downloadBackup()}>
          Сохранить копию
        </Button>
        <Button icon={Upload} disabled={isBusy} onClick={() => input.current?.click()}>
          Восстановить из файла
        </Button>
        <input
          ref={input}
          type="file"
          accept=".json,application/json"
          hidden
          aria-label="Файл резервной копии"
          onChange={(event) => {
            const [file] = event.target.files ?? [];
            // Иначе повторный выбор того же файла не вызовет событие.
            event.target.value = '';
            if (file) void open(file);
          }}
        />
      </div>
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      {opened && <ImportDialog opened={opened} onClose={() => setOpened(null)} />}
    </div>
  );
}
