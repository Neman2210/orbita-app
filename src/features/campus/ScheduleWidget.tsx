import type { WidgetProps } from '@/app/feature';
import { CampusEvents } from './CampusWidget';
import { lessonKinds } from './text';

export default function ScheduleWidget({ size }: WidgetProps) {
  return <CampusEvents size={size} caption="Расписание" empty="Занятия и экзамены на неделю появятся здесь." kinds={lessonKinds} />;
}
