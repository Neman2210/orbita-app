import { Bell, ClipboardList, Medal, Megaphone } from 'lucide-react';
import { Card, EmptyState, PageHeader } from '@/design';
import styles from './CampusPage.module.css';

const parts = [
  { icon: ClipboardList, caption: 'Задания и дедлайны', title: 'Заданий пока нет' },
  { icon: Medal, caption: 'Оценки', title: 'Оценок пока нет' },
  { icon: Megaphone, caption: 'Объявления', title: 'Объявлений пока нет' },
  { icon: Bell, caption: 'Уведомления', title: 'Уведомлений пока нет' },
];

export default function CampusPage() {
  return (
    <>
      <PageHeader title="Кампус" text="Кампус ещё не подключён. Вход появится здесь, а данные будут видны и без сети." />
      <div className={styles.page}>
        {parts.map(({ icon, caption, title }) => (
          <Card key={caption} icon={icon} caption={caption}>
            <EmptyState icon={icon} title={title} />
          </Card>
        ))}
      </div>
    </>
  );
}
