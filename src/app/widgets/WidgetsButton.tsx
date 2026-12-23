import { LayoutGrid } from 'lucide-react';
import { useState } from 'react';
import { Dialog, IconButton } from '@/design';
import WidgetToggles from './WidgetToggles';

/** Кнопка, открывающая выбор виджетов. */
export function WidgetsButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <IconButton size="sm" icon={LayoutGrid} label="Выбрать виджеты" onClick={() => setOpen(true)} />
      <Dialog open={open} onClose={() => setOpen(false)} title="Виджеты на экране «Сегодня»">
        <WidgetToggles />
      </Dialog>
    </>
  );
}
