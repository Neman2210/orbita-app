import { ExternalLink } from 'lucide-react';
import { Button, Dialog, showToast } from '@/design';
import { getPlatform } from '@/platform';
import { dayTitle } from './dates';
import styles from './EventDialog.module.css';
import { findOverlaps, kindTitles, statusOf, timeText, type EventItem, type PlanItem } from './items';
import { useClock } from './usePlan';

const sourceTitles = { campus: 'кампуса', contests: 'раздела «Конкурсы»' } as const;

/** Пара, экзамен или срок: только посмотреть. */
export function EventDialog({ item, around, onClose }: { item: EventItem; around: readonly PlanItem[]; onClose: () => void }) {
  const { campus } = useClock();
  const { event } = item;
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
