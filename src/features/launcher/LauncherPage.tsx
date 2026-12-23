import { Layers, Rocket } from 'lucide-react';
import { Card, EmptyState, PageHeader } from '@/design';
import { QuickLinks } from './QuickLinks';
import styles from './launcher.module.css';

export default function LauncherPage() {
  return (
    <>
      <PageHeader title="Запуск" text="Нужные приложения по одной кнопке." />
      <div className={styles.page}>
        <Card icon={Rocket} caption="Приложения">
          <QuickLinks />
        </Card>
        <Card icon={Layers} caption="Наборы">
          <EmptyState icon={Layers} title="Наборов пока нет" text="Набор откроет сразу несколько приложений." />
        </Card>
      </div>
    </>
  );
}
