import { Plus, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { repos, z, type Project } from '@/data';
import { Button, Dialog, IconButton, Input, SegmentedControl, SwatchPicker, Textarea } from '@/design';
import { attempt, createProject } from './projects';
import styles from './ProjectDialog.module.css';
import { adapterOf, parseSource, sourceKey } from './sources';
import { statusTitles } from './view';

const linkSchema = z.url({ protocol: /^https?$/ });
/** «example.com» тоже адрес. */
const toUrl = (text: string) => (/^https?:\/\//i.test(text.trim()) ? text.trim() : `https://${text.trim()}`);

export function ProjectDialog({ project, onClose, onSaved }: { project: Project | null; onClose: () => void; onSaved: () => void }) {
  const formId = useId();
  const titleField = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState(project?.title ?? '');
  const [description, setDescription] = useState(project?.description ?? '');
  const [status, setStatus] = useState(project?.status ?? 'active');
  const [color, setColor] = useState(project?.color ?? null);
  const [sources, setSources] = useState(project?.sources ?? []);
  const [source, setSource] = useState('');
  const [links, setLinks] = useState(project?.links ?? []);
  const [linkTitle, setLinkTitle] = useState('');
  const [linkUrl, setLinkUrl] = useState('');
  const [errors, setErrors] = useState<{ title?: string; source?: string; link?: string }>({});
  const [isSaving, setSaving] = useState(false);
  useEffect(() => {
    if (!project) titleField.current?.focus();
  }, [project]);

  /** Набранное, но не добавленное кнопкой, тоже сохраняется. Строка: причина отказа. */
  const withSource = () => {
    if (!source.trim()) return sources;
    const next = parseSource(source);
    if (typeof next === 'string') return next;
    return sources.some((other) => sourceKey(other) === sourceKey(next)) ? 'Этот источник уже добавлен' : [...sources, next];
  };
  const withLink = () => {
    if (!linkUrl.trim()) return linkTitle.trim() ? 'Добавь адрес' : links;
    const url = toUrl(linkUrl);
    if (!linkSchema.safeParse(url).success) return 'Адрес не похож на ссылку';
    return links.some((other) => other.url === url) ? 'Эта ссылка уже добавлена' : [...links, { title: linkTitle.trim(), url }];
  };
  const addSource = () => {
    const next = withSource();
    setErrors({ ...errors, source: typeof next === 'string' ? next : undefined });
    if (typeof next === 'string') return;
    setSources(next);
    setSource('');
  };
  const addLink = () => {
    const next = withLink();
    setErrors({ ...errors, link: typeof next === 'string' ? next : undefined });
    if (typeof next === 'string') return;
    setLinks(next);
    setLinkTitle('');
    setLinkUrl('');
  };

  const save = async () => {
    const [nextSources, nextLinks] = [withSource(), withLink()];
    setErrors({
      title: title.trim() ? undefined : 'Назови проект',
      source: typeof nextSources === 'string' ? nextSources : undefined,
      link: typeof nextLinks === 'string' ? nextLinks : undefined,
    });
    if (!title.trim() || typeof nextSources === 'string' || typeof nextLinks === 'string') return;
    setSaving(true);
    const fields = { title: title.trim(), description: description.trim(), status, color, sources: nextSources, links: nextLinks };
    const saved = await attempt(() => (project ? repos.projects.update(project.id, fields) : createProject(fields)));
    setSaving(false);
    if (!saved) return;
    onSaved();
    onClose();
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={project ? 'Проект' : 'Новый проект'}
      footer={
        <Button type="submit" form={formId} variant="primary" disabled={isSaving}>
          Сохранить
        </Button>
      }
    >
      <form
        id={formId}
        noValidate
        className={styles.form}
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <Input
          label="Название"
          ref={titleField}
          value={title}
          maxLength={120}
          error={errors.title}
          onChange={(event) => {
            setTitle(event.target.value);
            setErrors({ ...errors, title: undefined });
          }}
        />
        <Textarea label="О чём он" value={description} maxLength={1000} rows={2} onChange={(event) => setDescription(event.target.value)} />
        <div className={styles.group}>
          <span className={styles.label}>Статус</span>
          <SegmentedControl
            label="Статус"
            value={status}
            onChange={setStatus}
            options={(['active', 'paused', 'done'] as const).map((value) => ({ value, label: statusTitles[value] }))}
          />
        </div>
        <fieldset className={styles.group}>
          <legend className={styles.label}>Источники цифр</legend>
          {sources.length > 0 && (
            <ul className={styles.list}>
              {sources.map((item) => (
                <li key={sourceKey(item)}>
                  <span>
                    {item.ref} <small>{adapterOf(item.type)?.title ?? item.type}</small>
                  </span>
                  <IconButton
                    icon={X}
                    label={`Убрать источник: ${item.ref}`}
                    onClick={() => setSources(sources.filter((other) => other !== item))}
                  />
                </li>
              ))}
            </ul>
          )}
          <div className={styles.add}>
            <Input
              label="Репозиторий или канал"
              placeholder="owner/repo, @канал или ссылка"
              hint={project && sources.length < project.sources.length ? 'История убранного источника останется и вернётся вместе с ним.' : undefined}
              value={source}
              error={errors.source}
              spellCheck={false}
              autoCapitalize="none"
              onChange={(event) => {
                setSource(event.target.value);
                setErrors({ ...errors, source: undefined });
              }}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || !source.trim()) return;
                event.preventDefault();
                addSource();
              }}
            />
            <IconButton icon={Plus} label="Добавить источник" disabled={!source.trim()} onClick={addSource} />
          </div>
        </fieldset>
        <fieldset className={styles.group}>
          <legend className={styles.label}>Ссылки</legend>
          {links.length > 0 && (
            <ul className={styles.list}>
              {links.map((item) => (
                <li key={item.url}>
                  <span>
                    {item.title || item.url} {item.title && <small>{item.url}</small>}
                  </span>
                  <IconButton icon={X} label={`Убрать ссылку: ${item.title || item.url}`} onClick={() => setLinks(links.filter((other) => other !== item))} />
                </li>
              ))}
            </ul>
          )}
          <div className={styles.addLink}>
            <Input label="Подпись" placeholder="Макет" value={linkTitle} maxLength={60} onChange={(event) => setLinkTitle(event.target.value)} />
            <Input
              label="Адрес"
              type="url"
              placeholder="https://"
              value={linkUrl}
              error={errors.link}
              onChange={(event) => {
                setLinkUrl(event.target.value);
                setErrors({ ...errors, link: undefined });
              }}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || !linkUrl.trim()) return;
                event.preventDefault();
                addLink();
              }}
            />
            <IconButton icon={Plus} label="Добавить ссылку" disabled={!linkUrl.trim()} onClick={addLink} />
          </div>
        </fieldset>
        <div className={styles.group}>
          <span className={styles.label}>Цвет</span>
          <SwatchPicker label="Цвет" value={color} onChange={setColor} />
        </div>
      </form>
    </Dialog>
  );
}
