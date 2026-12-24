import { formatDateTime, formatDayMonth, formatTime, parseIsoDate, toIsoDate, type IsoDate } from '@/lib/date';
import type { Adapter, SourceError } from './sources';

const whole = new Intl.NumberFormat('ru-RU');
const compact = new Intl.NumberFormat('ru-RU', { notation: 'compact', maximumFractionDigits: 1 });
const signed = new Intl.NumberFormat('ru-RU', { signDisplay: 'exceptZero' });
const signedCompact = new Intl.NumberFormat('ru-RU', { notation: 'compact', maximumFractionDigits: 1, signDisplay: 'exceptZero' });

export const formatNumber = (value: number): string => whole.format(value);
export const formatShort = (value: number): string => (value < 10_000 ? whole : compact).format(value);
/** «без изменений» вместо нуля. */
export const formatChange = (by: number, short = false): string =>
  by === 0 ? 'без изменений' : (short && Math.abs(by) >= 10_000 ? signedCompact : signed).format(by);

/** Для плитки, где мало места. */
export const formatDelta = (by: number): string =>
  by === 0 ? '±0' : (Math.abs(by) >= 10_000 ? signedCompact : signed).format(by);

export const formatDay = (date: IsoDate): string => formatDayMonth(parseIsoDate(date));
const dayYear = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', year: 'numeric' });
const dayShort = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' });
/** Год только у прошлых лет. */
export const formatMoment = (iso: string, today: IsoDate): string => {
  const date = new Date(iso);
  return (toIsoDate(date).slice(0, 4) === today.slice(0, 4) ? dayShort : dayYear).format(date);
};

/** «в 14:05» сегодня, иначе с датой. */
export const formatWhen = (at: number, today: IsoDate): string =>
  toIsoDate(new Date(at)) === today ? `в ${formatTime(at)}` : formatDateTime(at);

const forms = new Intl.PluralRules('ru-RU');
export const plural = (count: number, one: string, few: string, many: string): string =>
  `${whole.format(count)} ${{ one, few, many, other: many, zero: many, two: few }[forms.select(count)]}`;

export function errorText(adapter: Adapter, { kind, retryAt }: SourceError, today: IsoDate): { title: string; text: string } {
  const { title } = adapter;
  switch (kind) {
    case 'nokey':
      return { title: 'Не подключено', text: `${title} отдаёт цифры только с ключом. Его нужно ввести один раз на каждом устройстве.` };
    case 'offline':
      return { title: `Нет связи с ${title}`, text: 'Цифры обновятся, когда появится сеть.' };
    case 'limit':
      return {
        title: `Лимит запросов ${title}`,
        text: `Попробуй снова ${retryAt ? formatWhen(retryAt, today).replace(/^в /, 'после ') : 'через минуту'}.${adapter.needsKey ? '' : ' С ключом лимит больше.'}`,
      };
    case 'key':
      return {
        title: 'Ключ не подошёл',
        text: adapter.needsKey
          ? 'Он неверный, ограничен по сайтам или для него не включён YouTube Data API v3.'
          : 'Он неверный или истёк. Замени его или удали: открытые репозитории видны и без ключа.',
      };
    case 'missing':
      return {
        title: 'Не найдено или нет доступа',
        text: adapter.needsKey
          ? 'Проверь ссылку на канал.'
          : 'Проверь адрес. Закрытому репозиторию нужен ключ с доступом к нему.',
      };
    case 'failed':
      return { title: `${title} ответил ошибкой`, text: 'Попробуем снова при следующем обновлении.' };
  }
}

/** Короткая пометка для виджета. */
export const errorWord: Record<SourceError['kind'], string> = {
  nokey: 'не подключено',
  offline: 'нет сети',
  limit: 'лимит',
  key: 'ключ не подошёл',
  missing: 'нет доступа',
  failed: 'сбой',
};
