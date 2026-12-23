import { ChartNoAxesColumn } from 'lucide-react';
import { Card, EmptyState, PageHeader } from '@/design';
import styles from './projects.module.css';

export default function ProjectsPage() {
  return (
    <>
      <PageHeader title="Проекты" text="Статистика YouTube и GitHub по каждому проекту." />
      <Card tone="tinted" className={styles.page}>
        <EmptyState
          icon={ChartNoAxesColumn}
          title="Проектов пока нет"
          text="У проекта будут свои источники, цифры за день и графики."
        />
      </Card>
    </>
  );
}
