import { ChartNoAxesColumn } from 'lucide-react';
import { Card } from '@/design';
import styles from './projects.module.css';

const metrics = ['Подписчики', 'Просмотры', 'Звёзды', 'Коммиты'];

export default function ProjectsWidget() {
  return (
    <Card icon={ChartNoAxesColumn} caption="Проекты" tone="tinted">
      <dl className={styles.metrics}>
        {metrics.map((metric) => (
          <div key={metric}>
            <dt>{metric}</dt>
            <dd>
              <span aria-hidden>–</span>
              <span className="visually-hidden">нет данных</span>
            </dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}
