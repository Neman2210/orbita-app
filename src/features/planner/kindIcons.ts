import { CalendarHeart, Flag, FlaskConical, GraduationCap, Presentation, type LucideIcon } from 'lucide-react';
import type { ExternalEventKind } from '@/data';

export const kindIcons: Record<ExternalEventKind, LucideIcon> = {
  lecture: Presentation,
  practice: FlaskConical,
  exam: GraduationCap,
  deadline: Flag,
  other: CalendarHeart,
};
