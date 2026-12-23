import { CloudOff, GraduationCap, Hourglass, KeyRound, LogIn, RefreshCw, type LucideIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { Button, Card, EmptyState, PageHeader, SegmentedControl } from '@/design';
import { getPlatform } from '@/platform';
import styles from './campus.module.css';
import { GradesTab } from './GradesTab';
import { LessonsTab } from './LessonsTab';
import { NewsTab } from './NewsTab';
import { refreshNow, refreshQuietly, signIn, useIsLoading } from './service';
import { useCampusStatus, type CampusProblem, type CampusStatus } from './state';
import { TasksTab } from './TasksTab';
import { updatedAt } from './text';

const tabs = [
  { value: 'lessons', label: 'Занятия' },
  { value: 'assignments', label: 'Задания' },
  { value: 'grades', label: 'Оценки' },
  { value: 'news', label: 'Новости' },
] as const;
type Tab = (typeof tabs)[number]['value'];

const problems: Record<CampusProblem, { icon: LucideIcon; title: string; text: string }> = {
  expired: { icon: KeyRound, title: 'Сессия кампуса закончилась', text: 'Войди снова, чтобы обновить данные.' },
  queue: { icon: Hourglass, title: 'Кампус поставил в очередь', text: 'Так бывает сразу после входа. Нажми «Обновить» через минуту.' },
  offline: { icon: CloudOff, title: 'Нет сети', text: 'Когда она вернётся, данные обновятся сами.' },
  timeout: { icon: Hourglass, title: 'Кампус не ответил вовремя', text: 'Попробуй обновить через пару минут.' },
  overloaded: { icon: Hourglass, title: 'Кампус перегружен', text: 'Сайт просит подождать. Попробуй обновить через несколько минут.' },
  'server-error': { icon: CloudOff, title: 'Кампус отвечает ошибкой', text: 'Попробуй обновить позже.' },
  unavailable: { icon: CloudOff, title: 'Кампус сейчас недоступен', text: 'На этом устройстве прочитать его нельзя.' },
};

export default function CampusPage() {
  const { campus, kind } = getPlatform();
  const status = useCampusStatus();

  if (!campus.available) {
    return (
      <>
        <PageHeader title="Кампус" />
        <Card>
          <EmptyState
            icon={GraduationCap}
            title="Здесь кампус пока недоступен"
            text={
              kind === 'ios'
                ? 'Вход на iPhone появится в одном из обновлений. Сейчас кампус работает в приложении для Windows.'
                : 'Кампус работает в приложении «Орбита» для Windows: браузер не даёт читать чужой сайт.'
            }
          />
        </Card>
      </>
    );
  }
  if (status === undefined) return <PageHeader title="Кампус" />;
  return status === null ? <SignedOut /> : <SignedIn status={status} />;
}

function SignInButton() {
  const [isOpen, setOpen] = useState(false);
  return (
    <Button
      variant="primary"
      icon={LogIn}
      disabled={isOpen}
      onClick={() => {
        setOpen(true);
        void signIn().finally(() => setOpen(false));
      }}
    >
      {isOpen ? 'Жду входа' : 'Войти'}
    </Button>
  );
}

const SignedOut = () => (
  <>
    <PageHeader title="Кампус" />
    <Card tone="tinted">
      <EmptyState
        icon={GraduationCap}
        title="Войди в кампус"
        text="Появятся занятия, задания, оценки и объявления, потом они видны и без сети. Пароль вводится на странице кампуса: приложение его не видит и не хранит."
        action={<SignInButton />}
      />
    </Card>
  </>
);

function SignedIn({ status }: { status: CampusStatus }) {
  const isLoading = useIsLoading();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const asked = pathname.split('/')[2];
  const tab: Tab = tabs.find(({ value }) => value === asked)?.value ?? 'lessons';

  useEffect(() => {
    void refreshQuietly({ withGrades: true });
  }, []);

  const { problem, loadedAt } = status;
  const updated = loadedAt === null ? null : `Обновлено ${updatedAt(loadedAt)}`;
  const notice = problem && problems[problem];
  const Icon = notice?.icon;

  return (
    <>
      <PageHeader
        title="Кампус"
        text={isLoading ? 'Обновляю данные…' : (updated ?? 'Данных ещё нет')}
        actions={
          <>
            <SegmentedControl
              label="Раздел кампуса"
              className={styles.tabs}
              options={tabs}
              value={tab}
              onChange={(next) => void navigate(next === 'lessons' ? '/campus' : `/campus/${next}`, { replace: true })}
            />
            <Button icon={RefreshCw} disabled={isLoading} onClick={() => void refreshNow()}>
              Обновить
            </Button>
          </>
        }
      />
      {notice && Icon && (
        <Card className={styles.notice}>
          <div className={styles.noticeRow} role="status">
            <Icon size={20} aria-hidden />
            <p>
              <strong>{notice.title}</strong>
              <span>
                {notice.text} {loadedAt !== null && 'Ниже показано сохранённое.'}
              </span>
            </p>
            {problem === 'expired' && <SignInButton />}
          </div>
        </Card>
      )}
      {tab === 'lessons' && <LessonsTab />}
      {tab === 'assignments' && <TasksTab />}
      {tab === 'grades' && <GradesTab />}
      {tab === 'news' && <NewsTab />}
    </>
  );
}
