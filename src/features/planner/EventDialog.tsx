import { ExternalLink } from 'lucide-react';
import { useState } from 'react';
import { Button, Checkbox, Dialog, showToast } from '@/design';
import { getPlatform } from '@/platform';
import { attempt, setLessonDone } from './actions';
import { dayTitle } from './dates';
import styles from './EventDialog.module.css';
import { canMark, findOverlaps, kindTitles, statusOf, timeText, type EventItem, type PlanItem } from './items';
import { useClock } from './usePlan';

const sourceTitles = { campus: 'кампуса', contests: 'раздела «Конкурсы»' } as const;

/** Пара, экзамен или срок: посмотреть, а занятие ещё и отметить. Там, где круг не помещается, отмечают здесь. */
export function EventDialog({ item, around, onClose }: { item: EventItem; around: readonly PlanItem[]; onClose: () => void }) {
  const { campus } = useClock();
  const { event } = item;
  const [done, setDoneShown] = useState(item.done);
  const { url } = event;
  const facts: [string, string | undefined][] = [
    ['Что', kindTitles[event.kind]],
    ['Когда', `${dayTitle(event.date, campus.date)}, ${timeText(item)}`],
    ['Где', event.room ?? (event.online ? 'Онлайн' : undefined)],
    ['Кто ведёт', event.teachers.join(', ')],
    ['Состояние', statusOf(event)?.title],
    ['Пересекается', findOverlaps(around).get(item.key)?.map(({ title }) => title).join(', ')],
  ];

  const open = async (target: string) => {
    const result = await getPlatform().openTarget({ kind: 'url', url: target });
    if (!result.ok) showToast({ tone: 'danger', text: result.message });
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={item.title}
      footer={
        url && (
          <Button icon={ExternalLink} onClick={() => void open(url)}>
            Открыть ссылку
          </Button>
        )
      }
    >
      {canMark(item) && (
        <Checkbox
          label="Сделано"
          className={styles.done}
          checked={done}
          onChange={(next) => {
            setDoneShown(next);
            void attempt(() => setLessonDone(item, next));
          }}
        />
      )}
      <dl className={styles.facts}>
        {facts.map(
          ([name, value]) =>
            value && (
              <div key={name}>
                <dt>{name}</dt>
                <dd>{value}</dd>
              </div>
            ),
        )}
      </dl>
      <p className={styles.note}>Взято из {sourceTitles[event.source]}, поэтому перенести нельзя.</p>
    </Dialog>
  );
}
