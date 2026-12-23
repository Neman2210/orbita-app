import { useId, useState, type ReactNode } from 'react';
import type { Folder } from '@/data';
import { Button, Dialog, Input } from '@/design';
import { buildTree, flattenTree } from './model/folders';
import styles from './dialogs.module.css';

export function FolderNameDialog({
  title,
  initial = '',
  submit,
  onClose,
  onSubmit,
}: {
  title: string;
  initial?: string;
  submit: string;
  onClose: () => void;
  onSubmit: (name: string) => void;
}) {
  const formId = useId();
  const [name, setName] = useState(initial);
  const [tried, setTried] = useState(false);
  return (
    <Dialog
      open
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Отмена</Button>
          <Button type="submit" form={formId} variant="primary">
            {submit}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();
          if (name.trim()) onSubmit(name.trim());
          else setTried(true);
        }}
      >
        <Input
          label="Название"
          value={name}
          maxLength={80}
          autoFocus
          error={tried && !name.trim() ? 'Напиши название папки' : null}
          onChange={(event) => setName(event.target.value)}
        />
      </form>
    </Dialog>
  );
}

/** Выбор папки: для записи или для другой папки. */
export function MoveDialog({
  title,
  folders,
  current,
  rootLabel,
  onClose,
  onMove,
}: {
  title: string;
  /** Только те, куда можно переместить. */
  folders: readonly Folder[];
  current: string | null;
  rootLabel: string;
  onClose: () => void;
  onMove: (folderId: string | null) => void;
}) {
  const name = useId();
  const [target, setTarget] = useState(current);
  const options = [
    { id: null, label: rootLabel, depth: 0 },
    ...flattenTree(buildTree(folders)).map(({ folder, depth }) => ({ id: folder.id, label: folder.name, depth })),
  ];
  return (
    <Dialog
      open
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Отмена</Button>
          <Button variant="primary" onClick={() => onMove(target)}>
            Переместить
          </Button>
        </>
      }
    >
      <div role="radiogroup" aria-label="Папка" className={styles.options}>
        {options.map(({ id, label, depth }) => (
          <label key={id ?? 'root'} className={styles.option} style={{ paddingInlineStart: `${12 + Math.min(depth, 6) * 18}px` }}>
            <input
              type="radio"
              name={name}
              checked={target === id}
              onChange={() => setTarget(id)}
              className="visually-hidden"
            />
            <span className={styles.dot} aria-hidden />
            <span className={styles.name}>{label}</span>
          </label>
        ))}
      </div>
    </Dialog>
  );
}

export function ConfirmDialog({
  title,
  children,
  confirm,
  onClose,
  onConfirm,
}: {
  title: string;
  children: ReactNode;
  confirm: string;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <Dialog
      open
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Отмена</Button>
          <Button variant="danger" onClick={onConfirm}>
            {confirm}
          </Button>
        </>
      }
    >
      <p className={styles.text}>{children}</p>
    </Dialog>
  );
}
