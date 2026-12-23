import { useEffect, useRef, useState } from 'react';
import { Dialog, Input } from '@/design';
import { getPlatform, type BoundProgram, type InstalledProgram } from '@/platform';
import styles from './launcher.module.css';

/** Программы из меню «Пуск». Страница знает только имя и временный id, саму программу помнит main. */
export function ProgramPicker({
  itemId,
  onPicked,
  onClose,
}: {
  itemId: string;
  onPicked: (program: BoundProgram) => void;
  onClose: () => void;
}) {
  const [programs, setPrograms] = useState<InstalledProgram[]>();
  const [query, setQuery] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  // showModal ставит фокус на «Закрыть», и пробел закрыл бы окно.
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => search.current?.focus(), []);

  useEffect(() => {
    let ignore = false;
    getPlatform()
      .desktop?.listInstalled()
      .then(
        (list) => {
          if (!ignore) setPrograms(list);
        },
        () => {
          if (!ignore) setError('Не получилось прочитать меню «Пуск». Закрой это окно и выбери файл.');
        },
      );
    return () => {
      ignore = true;
    };
  }, []);

  const pick = async (id: string) => {
    const { desktop } = getPlatform();
    if (!desktop) return;
    setBusy(true);
    try {
      onPicked(await desktop.bindInstalled(itemId, id));
    } catch {
      setError('Не получилось выбрать программу. Открой список ещё раз.');
      setBusy(false);
    }
  };

  const wanted = query.trim().toLowerCase();
  const found = programs?.filter(({ name }) => name.toLowerCase().includes(wanted));

  return (
    <Dialog open onClose={onClose} title="Программы на этом ПК">
      <div className={styles.picker}>
        <Input
          label="Найти программу"
          hideLabel
          type="search"
          placeholder="Найти программу"
          value={query}
          ref={search}
          onChange={(event) => setQuery(event.target.value)}
        />
        <div role="status" className={styles.result}>
          {!programs && !error && <p>Читаю меню «Пуск»…</p>}
          {found?.length === 0 && <p>Ничего не нашлось. Программу можно выбрать файлом.</p>}
        </div>
        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
        <ul className={styles.programs}>
          {found?.map(({ id, name }) => (
            <li key={id}>
              <button type="button" disabled={busy} onClick={() => void pick(id)}>
                {name}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </Dialog>
  );
}
