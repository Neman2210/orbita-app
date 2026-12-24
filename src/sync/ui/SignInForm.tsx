import { LogIn } from 'lucide-react';
import { useState, type SyntheticEvent } from 'react';
import { Button, Dialog, Input, showToast } from '@/design';
import { runtime } from '../app';
import { downloadBackup } from '../download';
import { checkProject, type Project } from '../project';
import { problemText } from '../protocol';
import type { SignInResult } from '../runtime';
import styles from './sync.module.css';

type Question = Extract<SignInResult, { kind: 'question' }>;

/** Данные устройства принадлежат другой учётной записи. Без явного ответа они не смешиваются и не удаляются. */
function AccountQuestion({ question, onClose }: { question: Question; onClose: () => void }) {
  const [isBusy, setBusy] = useState(false);
  const answer = async (mode: Parameters<Question['answer']>[0]) => {
    setBusy(true);
    try {
      await question.answer(mode);
      onClose();
    } catch {
      showToast({ tone: 'danger', text: 'Не получилось. Данные на устройстве не изменились.' });
      setBusy(false);
    }
  };
  const [previous, next] = [question.previous.email || 'прежняя', question.next.email || 'новая'];
  return (
    <Dialog
      open
      title="Другая учётная запись"
      onClose={() => {
        if (!isBusy) void answer(null);
      }}
      footer={
        <>
          <Button disabled={isBusy} onClick={() => void answer(null)}>
            Не входить
          </Button>
          <Button disabled={isBusy} onClick={() => void answer('merge')}>
            Объединить
          </Button>
          <Button variant="danger" disabled={isBusy} onClick={() => void answer('replace')}>
            Заменить
          </Button>
        </>
      }
    >
      <div className={styles.dialog}>
        <p>
          На этом устройстве данные записи {previous}. Ты входишь как {next}.
        </p>
        <p>
          <strong>Объединить:</strong> всё, что есть на устройстве, отправится и в новую запись. Подходит, если проект Supabase создан заново.
        </p>
        <p>
          <strong>Заменить:</strong> заметки, дела и остальное удалятся с этого устройства, вместо них загрузятся данные новой записи.
          Неотправленные правки пропадут, вернуть их можно будет только из резервной копии.
        </p>
        <div>
          <Button size="sm" disabled={isBusy} onClick={() => void downloadBackup()}>
            Сначала сохранить копию
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

export function SignInForm({ project, email: knownEmail }: { project: Project | null; email: string }) {
  const [url, setUrl] = useState(project?.url ?? '');
  const [key, setKey] = useState(project?.key ?? '');
  const [email, setEmail] = useState(knownEmail);
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<{ url?: string; key?: string; form?: string }>({});
  const [isBusy, setBusy] = useState(false);
  const [question, setQuestion] = useState<Question | null>(null);

  const submit = async (event: SyntheticEvent) => {
    event.preventDefault();
    const checked = checkProject(url, key);
    if (!checked.ok) {
      setErrors({ [checked.field]: checked.message });
      // Секретный ключ не остаётся даже в поле.
      if (checked.field === 'key') setKey('');
      return;
    }
    if (!email.trim() || !password) {
      setErrors({ form: 'Впиши почту и пароль.' });
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      const result = await runtime.signIn(checked.project, email.trim(), password);
      if (result.kind === 'failed') setErrors({ form: problemText[result.problem] });
      if (result.kind === 'question') setQuestion(result);
    } catch {
      setErrors({ form: problemText.device });
    } finally {
      setPassword('');
      setBusy(false);
    }
  };

  return (
    <>
      <form noValidate className={styles.form} onSubmit={(event) => void submit(event)}>
        <Input
          label="Адрес проекта"
          inputMode="url"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="https://abcd1234.supabase.co"
          value={url}
          error={errors.url}
          onChange={(event) => setUrl(event.target.value)}
        />
        <Input
          label="Публичный ключ"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="sb_publishable_…"
          value={key}
          error={errors.key}
          onChange={(event) => setKey(event.target.value)}
        />
        <Input
          label="Почта"
          type="email"
          autoComplete="username"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
        <Input
          label="Пароль"
          type="password"
          autoComplete="current-password"
          hint="Того пользователя, которого ты добавишь в Supabase. Пароль не сохраняется."
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
        {errors.form && (
          <p role="alert" className={styles.error}>
            {errors.form}
          </p>
        )}
        <div className={styles.actions}>
          <Button type="submit" icon={LogIn} disabled={isBusy}>
            {isBusy ? 'Вхожу…' : 'Войти'}
          </Button>
        </div>
      </form>
      {question && <AccountQuestion question={question} onClose={() => setQuestion(null)} />}
    </>
  );
}
