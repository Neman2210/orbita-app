import { Trash2 } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { Button, Input, showToast } from '@/design';
import { getPlatform } from '@/platform';
import { deleteKey, saveKey, useKeyPresence } from './keys';
import styles from './KeyForm.module.css';
import { linkProps } from './openLink';
import { refreshAfterKey } from './refresh';
import type { Adapter, AdapterId } from './sources';

const help: Record<AdapterId, { text: string; link: string; url: string }> = {
  github: {
    text: 'Не обязателен: открытые репозитории видны и так. С ключом больше запросов в час и доступны закрытые репозитории. Токену хватит чтения: Metadata и Contents.',
    link: 'Создать токен на GitHub',
    url: 'https://github.com/settings/personal-access-tokens/new',
  },
  youtube: {
    text: 'Нужен для любых цифр. В Google Cloud включи YouTube Data API v3 и создай ключ API. Ограничь его этим API, а ограничение по сайтам не включай.',
    link: 'Открыть Google Cloud',
    url: 'https://console.cloud.google.com/apis/library/youtube.googleapis.com',
  },
};

/** Ввод и удаление ключа. Сохранённый ключ обратно не показывается. */
export function KeyForm({ adapter, onSaved }: { adapter: Adapter; onSaved?: () => void }) {
  const formId = useId();
  const has = useKeyPresence()[adapter.id];
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const [isPersistent, setPersistent] = useState(true);
  useEffect(() => {
    getPlatform().secrets.isPersistent().then(setPersistent, () => setPersistent(false));
  }, []);
  const { text, link, url } = help[adapter.id];
  const again = () => void refreshAfterKey(adapter).catch(() => undefined);

  const save = async () => {
    setSaving(true);
    const problem = await saveKey(adapter, value);
    setSaving(false);
    setError(problem);
    if (problem) return;
    setValue('');
    showToast({ text: `Ключ ${adapter.title} сохранён` });
    again();
    onSaved?.();
  };
  const remove = async () => {
    if (!(await deleteKey(adapter))) {
      showToast({ tone: 'danger', text: 'Не удалось удалить ключ. Попробуй ещё раз' });
      return;
    }
    showToast({ text: `Ключ ${adapter.title} удалён с этого устройства` });
    again();
  };

  return (
    <div className={styles.key}>
      <p className={styles.text}>{text}</p>
      <form
        id={formId}
        className={styles.form}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <Input
          label={`Ключ ${adapter.title}`}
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
          <Button variant="danger" icon={Trash2} aria-label={`Удалить ключ ${adapter.title}`} onClick={() => void remove()}>
            Удалить
          </Button>
        )}
      </form>
      <p className={styles.text}>
        {isPersistent
          ? 'Ключ хранится только на этом устройстве и не синхронизируется. '
          : 'Постоянного хранилища ключей здесь нет: ключ забудется, когда приложение закроется. '}
        <a {...linkProps(url)} className={styles.link}>
          {link}
        </a>
      </p>
    </div>
  );
}
