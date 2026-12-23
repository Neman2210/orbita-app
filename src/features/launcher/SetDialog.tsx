import { useId, useState, type FormEvent } from 'react';
import { repos, type LauncherSet } from '@/data';
import { Button, Checkbox, Dialog, Input, showToast } from '@/design';
import { getPlatform } from '@/platform';
import { LookFields } from './LookFields';
import { addSet, titleOf, type Item } from './model';
import styles from './launcher.module.css';

export function SetDialog({
  set,
  items,
  onClose,
}: {
  set: LauncherSet | null;
  items: readonly Item[];
  onClose: () => void;
}) {
  const formId = useId();
  const [title, setTitle] = useState(set?.title ?? '');
  const [itemIds, setItemIds] = useState<string[]>(set?.itemIds ?? []);
  const [icon, setIcon] = useState(set?.icon ?? 'layers');
  const [color, setColor] = useState(set?.color ?? null);
  const [errors, setErrors] = useState<{ title?: string; items?: string }>({});
  const onDesktop = getPlatform().desktop !== null;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const problems: typeof errors = {};
    if (!title.trim()) problems.title = 'Напиши название';
    if (!items.some(({ id }) => itemIds.includes(id))) problems.items = 'Отметь хотя бы один ярлык';
    setErrors(problems);
    if (Object.keys(problems).length > 0) return;
    try {
      const fields = { title: title.trim(), itemIds, icon, color };
      if (set) await repos.launcherSets.update(set.id, fields);
      else await addSet(fields);
      onClose();
    } catch {
      showToast({ text: 'Не получилось сохранить набор. Возможно, его удалили на другом устройстве.', tone: 'danger' });
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={set ? 'Набор' : 'Новый набор'}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Отмена
          </Button>
          <Button type="submit" form={formId} variant="primary">
            {set ? 'Сохранить' : 'Создать'}
          </Button>
        </>
      }
    >
      <form id={formId} className={styles.form} noValidate onSubmit={(event) => void submit(event)}>
        <Input
          label="Название"
          value={title}
          maxLength={60}
          placeholder="Например, учёба"
          error={errors.title}
          onChange={(event) => setTitle(event.target.value)}
        />
        <fieldset className={styles.group}>
          <legend>Что открыть</legend>
          {items.map((item) => (
            <Checkbox
              key={item.id}
              className={styles.check}
              label={titleOf(item, onDesktop)}
              checked={itemIds.includes(item.id)}
              onChange={(checked) =>
                setItemIds((ids) => (checked ? [...ids, item.id] : ids.filter((id) => id !== item.id)))
              }
            />
          ))}
          {errors.items && (
            <p className={styles.error} role="alert">
              {errors.items}
            </p>
          )}
        </fieldset>
        <LookFields icon={icon} color={color} onIcon={setIcon} onColor={setColor} />
      </form>
    </Dialog>
  );
}
