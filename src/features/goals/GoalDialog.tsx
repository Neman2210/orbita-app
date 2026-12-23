import { Plus, Trash2, X } from 'lucide-react';
import { useId, useState } from 'react';
import { newId, repos, type Goal } from '@/data';
import { Button, Dialog, IconButton, Input, SegmentedControl, showToast, SwatchPicker, Textarea } from '@/design';
import { attempt } from '../planner/actions';
import { useFocusOnOpen } from '../planner/useFocusOnOpen';
import styles from './GoalsPage.module.css';

type Measure = 'number' | 'steps' | 'simple';

/** «1,5» и «1.5» одно и то же. `NaN` у непонятного. */
const toNumber = (text: string) => Number(text.trim().replace(/\s/g, '').replace(',', '.') || NaN);

export function GoalDialog({ goal, year, onClose }: { goal: Goal | null; year: number; onClose: () => void }) {
  const formId = useId();
  const titleField = useFocusOnOpen<HTMLInputElement>(!goal);
  const [title, setTitle] = useState(goal?.title ?? '');
  const [description, setDescription] = useState(goal?.description ?? '');
  const [measure, setMeasure] = useState<Measure>(!goal || goal.target !== null ? 'number' : goal.milestones.length > 0 ? 'steps' : 'simple');
  const [target, setTarget] = useState(goal?.target?.toString() ?? '');
  const [current, setCurrent] = useState(goal?.current.toString() ?? '0');
  const [unit, setUnit] = useState(goal?.unit ?? '');
  const [steps, setSteps] = useState(goal?.milestones ?? []);
  const [step, setStep] = useState('');
  const [deadline, setDeadline] = useState(goal?.deadline ?? '');
  const [color, setColor] = useState(goal?.color ?? null);
  const [isChecked, setChecked] = useState(false);
  const [isSaving, setSaving] = useState(false);

  const targetNumber = toNumber(target);
  const currentNumber = toNumber(current);
  // Набранный, но не добавленный шаг тоже сохраняется.
  const allSteps = step.trim() ? [...steps, { id: newId(), title: step.trim(), done: false }] : steps;
  const errors = {
    title: title.trim() ? null : 'Назови цель',
    target: measure !== 'number' || (Number.isFinite(targetNumber) && targetNumber > 0) ? null : 'Число больше нуля',
    current: measure !== 'number' || Number.isFinite(currentNumber) ? null : 'Нужно число',
    steps: measure !== 'steps' || allSteps.length > 0 ? null : 'Добавь хотя бы один шаг',
  };
  const shown = (error: string | null) => (isChecked ? error : null);

  const addStep = () => {
    setSteps(allSteps);
    setStep('');
  };

  const save = async () => {
    setChecked(true);
    if (isSaving || Object.values(errors).some(Boolean)) return;
    setSaving(true);
    const fields = {
      title: title.trim(),
      description: description.trim(),
      target: measure === 'number' ? targetNumber : null,
      current: measure === 'number' ? currentNumber : 0,
      unit: measure === 'number' ? unit.trim() : '',
      milestones: measure === 'steps' ? allSteps : [],
      doneAt: measure === 'simple' ? (goal?.doneAt ?? null) : null,
      deadline: deadline || null,
      color,
    };
    const saved = await attempt(() => (goal ? repos.goals.update(goal.id, fields) : repos.goals.create({ ...fields, year, order: Date.now() })));
    setSaving(false);
    if (saved) onClose();
  };

  const remove = async () => {
    if (!goal) return;
    const isRemoved = await attempt(async () => {
      await repos.goals.softDelete(goal.id);
      return true;
    });
    if (!isRemoved) return;
    onClose();
    showToast({ text: `Удалено: ${goal.title}`, action: { label: 'Вернуть', onSelect: () => void attempt(() => repos.goals.restore(goal.id)) } });
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={goal ? 'Цель' : `Новая цель на ${year}`}
      footer={
        <>
          {goal && (
            <Button variant="danger" icon={Trash2} className={styles.remove} onClick={() => void remove()}>
              Удалить
            </Button>
          )}
          <Button type="submit" form={formId} variant="primary" disabled={isSaving}>
            Сохранить
          </Button>
        </>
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
        <Input label="Название" ref={titleField} value={title} maxLength={200} error={shown(errors.title)} onChange={(event) => setTitle(event.target.value)} />
        <div className={styles.group}>
          <span className={styles.label}>Как считать</span>
          <SegmentedControl<Measure>
            label="Как считать"
            value={measure}
            onChange={setMeasure}
            options={[
              { value: 'number', label: 'Число' },
              { value: 'steps', label: 'Шаги' },
              { value: 'simple', label: 'Сделано' },
            ]}
          />
        </div>
        {measure === 'number' && (
          <div className={styles.numbers}>
            <Input label="Сейчас" inputMode="decimal" value={current} error={shown(errors.current)} onChange={(event) => setCurrent(event.target.value)} />
            <Input label="Нужно" inputMode="decimal" value={target} error={shown(errors.target)} onChange={(event) => setTarget(event.target.value)} />
            <Input label="Чего" placeholder="книг" value={unit} maxLength={20} onChange={(event) => setUnit(event.target.value)} />
          </div>
        )}
        {measure === 'steps' && (
          <div className={styles.group}>
            {steps.length > 0 && (
              <ul className={styles.steps}>
                {steps.map(({ id, title: name }) => (
                  <li key={id}>
                    <span>{name}</span>
                    <IconButton size="sm" icon={X} label={`Убрать шаг: ${name}`} onClick={() => setSteps(steps.filter((other) => other.id !== id))} />
                  </li>
                ))}
              </ul>
            )}
            <div className={styles.addStep}>
              <Input
                label="Новый шаг"
                hideLabel
                placeholder="Новый шаг"
                value={step}
                maxLength={200}
                error={shown(errors.steps)}
                onChange={(event) => setStep(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter' || !step.trim()) return;
                  event.preventDefault();
                  addStep();
                }}
              />
              <IconButton icon={Plus} label="Добавить шаг" disabled={!step.trim()} onClick={addStep} />
            </div>
          </div>
        )}
        <Input label="Срок" type="date" value={deadline} onChange={(event) => setDeadline(event.target.value)} />
        <Textarea label="Зачем это нужно" value={description} onChange={(event) => setDescription(event.target.value)} />
        <div className={styles.group}>
          <span className={styles.label}>Цвет</span>
          <SwatchPicker label="Цвет" value={color} onChange={setColor} />
        </div>
      </form>
    </Dialog>
  );
}
