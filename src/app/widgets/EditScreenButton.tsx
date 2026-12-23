import { LayoutGrid } from 'lucide-react';
import { use } from 'react';
import { IconButton } from '@/design';
import { StartEditing } from './editing';

/** Кнопка в шапке виджета даты. Сама исчезает там, где править нечего. */
export function EditScreenButton() {
  const start = use(StartEditing);
  return start && <IconButton size="sm" icon={LayoutGrid} label="Изменить экран" onClick={start} />;
}
