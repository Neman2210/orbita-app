import type { WidgetProps } from '@/app/feature';
import { CampusEvents } from './CampusWidget';
import { lessonKinds } from './text';

export default function NextLessonWidget({ size }: WidgetProps) {
  return <CampusEvents size={size} caption="Следующая пара" empty="" kinds={lessonKinds} />;
}
