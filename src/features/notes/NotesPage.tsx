import { Folder, NotebookPen } from 'lucide-react';
import { Card, EmptyState, PageHeader } from '@/design';
import styles from './NotesPage.module.css';

export default function NotesPage() {
  return (
    <>
      <PageHeader title="Заметки" text="Папки, записи и чек-листы. Всё хранится на устройстве и открывается без сети." />
      <div className={styles.page}>
        <Card icon={Folder} caption="Папки">
          <EmptyState compact title="Папок пока нет" />
        </Card>
        <Card icon={NotebookPen} caption="Записи">
          <EmptyState icon={NotebookPen} title="Записей пока нет" text="Здесь появится список и редактор." />
        </Card>
      </div>
    </>
  );
}
