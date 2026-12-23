import { ChartNoAxesColumn } from 'lucide-react';
import type { WidgetProps } from '@/app/feature';
import { Card } from '@/design';
import styles from './projects.module.css';

const metrics = ['Подписчики', 'Звёзды', 'Просмотры', 'Коммиты'];

export default function ProjectsWidget({ size }: WidgetProps) {
  return (
    <Card icon={ChartNoAxesColumn} caption="Проекты" tone="tinted">
      <dl className={size === 'S' ? styles.rows : styles.metrics}>
        {metrics.slice(0, size === 'S' ? 2 : 4).map((metric) => (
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
