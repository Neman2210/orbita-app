import { Trash2 } from 'lucide-react';
import { useEffect, useState, type MouseEvent } from 'react';
import { Button, Input, showToast } from '@/design';
import { getPlatform } from '@/platform';
import styles from './KeySection.module.css';
import { deleteKey, saveKey, useHasKey } from './keys';

const url = 'https://platform.claude.com/settings/keys';

/** Настройки: ключ Claude для мини-чата. Сохранённый ключ обратно не показывается. */
export default function KeySection() {
  const has = useHasKey();
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const [isPersistent, setPersistent] = useState(true);
  useEffect(() => {
    getPlatform().secrets.isPersistent().then(setPersistent, () => setPersistent(false));
  }, []);

  const save = async () => {
    setSaving(true);
    const problem = await saveKey(value);
    setSaving(false);
    setError(problem);
    if (problem) return;
    setValue('');
    showToast({ text: 'Ключ Claude сохранён' });
  };
  const remove = async () => {
    if (await deleteKey()) showToast({ text: 'Ключ Claude удалён с этого устройства' });
    else showToast({ tone: 'danger', text: 'Не удалось удалить ключ. Попробуй ещё раз' });
  };
  const openSite = (event: MouseEvent) => {
    event.preventDefault();
    const failed = (text: string) => showToast({ tone: 'danger', text });
    getPlatform()
      .openTarget({ kind: 'url', url })
      .then(
        (result) => void (result.ok || failed(result.message)),
        () => failed('Не удалось открыть ссылку.'),
      );
  };

  return (
    <div className={styles.section}>
      <p>Чат сам понимает простые фразы, без интернета и бесплатно. С ключом Claude он разберёт и сложные. Платишь ты со своего счёта Claude, одна фраза стоит доли цента.</p>
      <form
        className={styles.form}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <Input
          label="Ключ Claude"
          type="password"
          autoComplete="new-password"
          spellCheck={false}
          autoCapitalize="none"
          placeholder={has ? 'Сохранён, можно заменить' : 'Вставь ключ'}
          value={value}
          error={error}
          onChange={(event) => {
            setValue(event.target.value);
            setError(null);
          }}
        />
        <Button type="submit" disabled={isSaving}>
          {has ? 'Заменить' : 'Сохранить'}
        </Button>
        {has && (
          <Button variant="danger" icon={Trash2} aria-label="Удалить ключ Claude" onClick={() => void remove()}>
            Удалить
          </Button>
        )}
      </form>
      <p>
        <strong>Что уходит в Claude:</strong> только фраза, которую чат не понял сам, твои ответы на его вопросы, сегодняшняя дата и время. Заметки, дела, названия папок, кампус и почта не
        отправляются.
      </p>
      <p>
        {isPersistent ? 'Ключ хранится только на этом устройстве и не синхронизируется. ' : 'Постоянного хранилища ключей здесь нет: ключ забудется, когда приложение закроется. '}
        <a href={url} target="_blank" rel="noopener noreferrer" className={styles.link} onClick={openSite}>
          Где взять ключ
        </a>
      </p>
    </div>
  );
}
