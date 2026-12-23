import { ChevronDown, Search, X } from 'lucide-react';
import { Button, Card, Input, Menu, SegmentedControl } from '@/design';
import { cx } from '@/lib/cx';
import { defaultFilters, type Filters } from '../settings';
import { isFiltered, showsMarks } from '../view';
import styles from './FilterBar.module.css';

const geo: Record<Filters['geo'], string> = {
  any: 'Везде', mine: 'Казахстан и онлайн', kz: 'Только Казахстан', online: 'Только онлайн', abroad: 'За рубежом',
};
const who: Record<Filters['who'], string> = { any: 'Не важно', школьники: 'Школьник', студенты: 'Студент' };
const order: Record<Filters['order'], string> = { priority: 'По приоритету', date: 'По сроку' };
const show: Record<Filters['show'], string> = {
  all: 'Все', new: 'Новые', week: '7 дней', saved: 'Сохранённые', applied: 'Поданные', hidden: 'Скрытые',
};

/** Кнопка с меню вместо системного списка: выглядит как остальные и открывается с клавиатуры. */
function Choice<T extends string>({
  label,
  value,
  options,
  initial,
  onChange,
}: {
  label: string;
  value: T;
  options: Record<T, string>;
  initial: T;
  onChange: (value: T) => void;
}) {
  const keys = Object.keys(options) as T[];
  return (
    <Menu
      label={label}
      items={keys.map((key) => ({ label: options[key], checked: key === value, onSelect: () => onChange(key) }))}
      trigger={(props) => (
        <Button className={cx(value !== initial && styles.active)} {...props}>
          <span className={styles.name}>{label}:</span> {options[value] ?? value}
          <ChevronDown size={14} aria-hidden />
        </Button>
      )}
    />
  );
}

export function FilterBar({
  filters,
  query,
  types,
  counts,
  onChange,
  onQuery,
}: {
  filters: Filters;
  query: string;
  /** Виды событий, самые частые первыми. */
  types: readonly string[];
  counts: Record<'saved' | 'applied', number>;
  onChange: (change: Partial<Filters>) => void;
  onQuery: (query: string) => void;
}) {
  const typeOptions = Object.fromEntries([['', 'Всё'], ...types.map((type) => [type, type])]) as Record<string, string>;
  const count = (value: Filters['show']) => (value === 'saved' || value === 'applied') && counts[value];
  return (
    <Card className={styles.bar}>
      <div className={styles.search}>
        <Search size={17} aria-hidden />
        <Input
          label="Поиск по списку"
          hideLabel
          type="search"
          placeholder="ИИ, робот, дизайн"
          value={query}
          onChange={(event) => onQuery(event.target.value)}
        />
      </div>
      <SegmentedControl
        label="Показать"
        className={styles.show}
        value={filters.show}
        options={(Object.keys(show) as Filters['show'][]).map((value) => ({
          value,
          label: count(value) ? `${show[value]} ${count(value)}` : show[value],
        }))}
        onChange={(value) => onChange({ show: value })}
      />
      <div className={styles.choices}>
        <Choice label="Где" options={geo} value={filters.geo} initial="any" onChange={(value) => onChange({ geo: value })} />
        <Choice label="Что" options={typeOptions} value={filters.type} initial="" onChange={(type) => onChange({ type })} />
        <Choice label="Кто я" options={who} value={filters.who} initial="any" onChange={(value) => onChange({ who: value })} />
        {!showsMarks(filters) && (
          <Choice
            label="Порядок"
            options={order}
            value={filters.order}
            initial="priority"
            onChange={(value) => onChange({ order: value })}
          />
        )}
        {isFiltered(filters, query) && (
          <Button
            variant="ghost"
            icon={X}
            onClick={() => {
              onQuery('');
              onChange({ geo: defaultFilters.geo, type: defaultFilters.type, who: defaultFilters.who });
            }}
          >
            Сбросить
          </Button>
        )}
      </div>
    </Card>
  );
}
