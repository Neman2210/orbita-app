import { Trophy } from 'lucide-react';
import { Card, EmptyState, PageHeader } from '@/design';
import styles from './ContestsPage.module.css';

export default function ContestsPage() {
  return (
    <>
      <PageHeader title="Конкурсы" text="Хакатоны, олимпиады и соревнования из разных источников в одном списке." />
      <Card tone="tinted" className={styles.page}>
        <EmptyState
          icon={Trophy}
          title="Поиск ещё не подключён"
          text="Здесь появятся найденные конкурсы: сроки, призы и отметки «Сохранить» и «Подал заявку»."
        />
      </Card>
    </>
  );
}
