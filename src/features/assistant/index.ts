import { MessageCircle } from 'lucide-react';
import type { SettingsSectionDefinition } from '@/app/feature';

/** Мини-чат. Страницы у него нет: кнопка живёт в оболочке, а окно грузится при открытии. */
export { AssistantButton } from './AssistantButton';

export const assistantSettings: readonly SettingsSectionDefinition[] = [
  { id: 'assistant.key', title: 'Помощник', icon: MessageCircle, order: 75, load: () => import('./KeySection') },
];
