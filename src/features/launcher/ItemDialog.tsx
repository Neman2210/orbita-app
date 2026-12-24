import { FolderOpen, List, RotateCcw } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { newId } from '@/data';
import { Button, Dialog, Input, SegmentedControl, showToast } from '@/design';
import { getPlatform, type BoundProgram } from '@/platform';
import { iconOf } from './icons';
import { LookFields } from './LookFields';
import { addItem, defaultIcon, parseSite, restoreItem, safeLink, saveItem, type Item } from './model';
import { ProgramPicker } from './ProgramPicker';
import styles from './launcher.module.css';

interface Props {
  /** `null`: новый ярлык. */
  item: Item | null;
  removed: readonly Item[];
  /** Имя программы, уже выбранной для ярлыка на этом ПК. */
  program: string | undefined;
  onClose: () => void;
  onProgramsChanged: () => Promise<void>;
}

const notProgram = 'Этот файл добавить нельзя. Нужна программа с этого ПК, файл .exe.';

export function ItemDialog({ item, removed, program, onClose, onProgramsChanged }: Props) {
  const formId = useId();
  const { desktop } = getPlatform();
  const [id] = useState(() => item?.id ?? newId());
  const [kind, setKind] = useState<Item['kind']>(item?.kind ?? 'url');
  const [title, setTitle] = useState(item?.title ?? '');
  const [address, setAddress] = useState(item?.url ?? '');
  const [phoneLink, setPhoneLink] = useState(item?.iosUrl ?? '');
  const [icon, setIcon] = useState<string | null>(item?.icon ?? null);
  const [color, setColor] = useState(item?.color ?? null);
  const [chosen, setChosen] = useState(program);
  const [errors, setErrors] = useState<{ title?: string; address?: string; phoneLink?: string; program?: string }>({});
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  /** Выбор до «Сохранить» лежит в main под черновым id: отмена ничего не меняет у самого ярлыка. */
  const [draft] = useState(newId);
  const [pending, setPending] = useState<'draft' | 'search' | null>(null);
  const closed = useRef(false);
  /** Пока идёт поиск, прежняя программа лежит только под черновым id: стереть его значит её потерять. */
  const searching = useRef(false);

  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
      if (!searching.current) void getPlatform().desktop?.forgetProgram(draft).catch(() => undefined);
    };
  }, [draft]);

  const accept = ({ name }: BoundProgram) => {
    // Окно закрыли, пока владелец выбирал файл.
    if (closed.current) {
      void desktop?.forgetProgram(draft).catch(() => undefined);
      return;
    }
    setPending('draft');
    setChosen(name);
    setErrors({});
    if (!title) setTitle(name.replace(/\.exe$/i, ''));
  };

  const choose = async () => {
    if (!desktop) return;
    setBusy(true);
    try {
      const picked = await desktop.pickProgram(draft);
      if (picked) accept(picked);
    } catch {
      setErrors({ program: notProgram });
    } finally {
      setBusy(false);
    }
  };

  /** Показывает, что найдёт поиск, и возвращает прежнюю программу: сменит её только «Сохранить». */
  const searchAgain = async () => {
    if (!desktop) return;
    setBusy(true);
    searching.current = true;
    try {
      const nameOf = async () => (await desktop.listPrograms()).find(({ itemId }) => itemId === id)?.name;
      const before = await nameOf();
      if (before) await desktop.bindInstalled(draft, id);
      let found: string | undefined;
      try {
        await desktop.forgetProgram(id);
        found = await nameOf();
      } finally {
        if (before) await desktop.bindInstalled(id, draft);
      }
      if (found) {
        setPending('search');
        setChosen(found);
      } else {
        setPending(null);
        setChosen(before);
      }
      setErrors(found ? {} : { program: 'Программа в меню «Пуск» не нашлась. Выбери её вручную.' });
    } catch {
      setErrors({ program: 'Поиск не удался. Выбери программу вручную.' });
    } finally {
      searching.current = false;
      if (closed.current) void desktop.forgetProgram(draft).catch(() => undefined);
      setBusy(false);
    }
  };

  const saveProgram = async () => {
    if (!desktop || kind === 'url' || !pending) return;
    if (pending === 'draft') await desktop.bindInstalled(id, draft);
    else await desktop.forgetProgram(id);
    await onProgramsChanged();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const url = kind === 'url' ? parseSite(address) : null;
    const iosUrl = kind !== 'url' && phoneLink.trim() ? safeLink(phoneLink) : null;
    const name = title.trim() || (url ? new URL(url).hostname.replace(/^www\./, '') : '');
    const problems: typeof errors = {};
    if (kind === 'url' && !url) problems.address = 'Нужен адрес сайта, например youtube.com';
    if (kind === 'program' && !item && !chosen) problems.program = 'Сначала выбери программу';
    if (kind !== 'url' && phoneLink.trim() && !iosUrl) problems.phoneLink = 'Подойдёт ссылка https:// или tg://';
    if (!name && !problems.address && !problems.program) problems.title = 'Напиши название';
    setErrors(problems);
    if (Object.keys(problems).length > 0) return;

    setBusy(true);
    try {
      const fields = { title: name, url, iosUrl, icon, color };
      if (item) await saveItem(item, fields);
      else await addItem(id, { kind, ...fields });
      await saveProgram();
      onClose();
    } catch {
      showToast({ text: 'Не получилось сохранить ярлык или программу. Попробуй ещё раз.', tone: 'danger' });
      setBusy(false);
    }
  };

  const look = icon ?? defaultIcon({ kind, builtinId: item?.builtinId ?? null });

  return (
    <>
      <Dialog
        open
        onClose={onClose}
        title={item ? 'Ярлык' : 'Новый ярлык'}
        footer={
          <>
            <Button variant="ghost" onClick={onClose}>
              Отмена
            </Button>
            <Button type="submit" form={formId} variant="primary" disabled={busy}>
              {item ? 'Сохранить' : 'Добавить'}
            </Button>
          </>
        }
      >
        <form id={formId} className={styles.form} noValidate onSubmit={(event) => void submit(event)}>
          {!item && removed.length > 0 && (
            <fieldset className={styles.group}>
              <legend>Вернуть удалённый</legend>
              <div className={styles.row}>
                {removed.map((old) => (
                  <Button
                    key={old.id}
                    icon={iconOf(old.icon, defaultIcon(old))}
                    onClick={() => void restoreItem(old.id).then(onClose)}
                  >
                    {old.title}
                  </Button>
                ))}
              </div>
            </fieldset>
          )}
          {!item && desktop && (
            <SegmentedControl
              label="Что открывать"
              options={[
                { value: 'url', label: 'Сайт' },
                { value: 'program', label: 'Программа' },
              ]}
              value={kind === 'program' ? 'program' : 'url'}
              onChange={(next) => {
                setKind(next);
                setErrors({});
              }}
            />
          )}
          {kind === 'url' && (
            <Input
              label="Адрес"
              type="url"
              inputMode="url"
              placeholder="youtube.com"
              value={address}
              error={errors.address}
              onChange={(event) => setAddress(event.target.value)}
            />
          )}
          {kind !== 'url' && desktop && (
            <div className={styles.group} role="group" aria-label="Программа на этом ПК">
              <p className={styles.label}>Программа на этом ПК</p>
              <div className={styles.row}>
                <span className={styles.program}>{chosen ?? 'Не выбрана'}</span>
                <Button icon={List} disabled={busy} onClick={() => setPicking(true)}>
                  Из меню «Пуск»
                </Button>
                <Button icon={FolderOpen} disabled={busy} onClick={() => void choose()}>
                  Выбрать файл
                </Button>
                {item?.kind === 'builtin' && (
                  <Button variant="ghost" icon={RotateCcw} disabled={busy} onClick={() => void searchAgain()}>
                    Найти снова
                  </Button>
                )}
              </div>
              {errors.program && (
                <p className={styles.error} role="alert">
                  {errors.program}
                </p>
              )}
            </div>
          )}
          <Input
            label="Название"
            value={title}
            maxLength={60}
            placeholder={kind === 'url' ? 'Можно не писать, возьмём адрес' : undefined}
            error={errors.title}
            onChange={(event) => setTitle(event.target.value)}
          />
          {kind === 'program' && (
            <Input
              label="Ссылка для iPhone, если есть"
              value={phoneLink}
              placeholder="https://"
              error={errors.phoneLink}
              onChange={(event) => setPhoneLink(event.target.value)}
            />
          )}
          <LookFields icon={look} color={color} onIcon={setIcon} onColor={setColor} />
        </form>
      </Dialog>
      {picking && (
        <ProgramPicker
          itemId={draft}
          onClose={() => setPicking(false)}
          onPicked={(picked) => {
            setPicking(false);
            accept(picked);
          }}
        />
      )}
    </>
  );
}
