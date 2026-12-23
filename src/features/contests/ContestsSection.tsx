import { Trash2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { updateSetting, useSetting, type JsonValue, type SettingDefinition } from '@/data';
import { Button, IconButton, Input, showToast, Toggle } from '@/design';
import styles from './ContestsSection.module.css';
import { sourceNames, sources, type SourceName } from './engine';
import {
  channelName, channelsSetting, feedsSetting, isFeed, majorSetting, maxItems, queriesSetting, sourcesSetting,
} from './settings';

/** Правка поверх последнего сохранённого значения. Ошибка записи видна, а не теряется. */
async function save<T extends JsonValue>(setting: SettingDefinition<T>, change: (current: T) => T): Promise<void> {
  try {
    await updateSetting(setting, change);
  } catch {
    showToast({ tone: 'danger', text: 'Не удалось сохранить настройку.' });
  }
}

/** Убранное можно вернуть на то же место. */
function remove<T extends JsonValue>(setting: SettingDefinition<T[]>, item: T, index: number, text: string) {
  const same = (other: T) => JSON.stringify(other) === JSON.stringify(item);
  void save(setting, (items) => items.filter((other) => !same(other)));
  showToast({
    text,
    action: {
      label: 'Вернуть',
      onSelect: () => void save(setting, (items) => (items.some(same) ? items : items.toSpliced(index, 0, item))),
    },
  });
}

function Part({ title, count, hint, children }: { title: string; count: string; hint: string; children: ReactNode }) {
  return (
    <details className={styles.part}>
      <summary>
        <span>{title}</span>
        <span className={styles.count}>{count}</span>
      </summary>
      <p className={styles.hint}>{hint}</p>
      {children}
    </details>
  );
}

function Row({ title, text, children, onRemove }: { title: string; text?: string; children?: ReactNode; onRemove: () => void }) {
  return (
    <li>
      <span className={styles.name}>
        <span>{title}</span>
        {text && <small>{text}</small>}
      </span>
      {children}
      <IconButton size="sm" icon={Trash2} label={`Убрать «${title}»`} onClick={onRemove} />
    </li>
  );
}

/** Поле и кнопка «Добавить». `check` возвращает причину отказа. */
function Add({
  label,
  placeholder,
  check,
  onAdd,
}: {
  label: string;
  placeholder: string;
  check: (value: string) => string | null;
  onAdd: (value: string) => void;
}) {
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className={styles.add}
      onSubmit={(event) => {
        event.preventDefault();
        const next = value.trim();
        const problem = next ? check(next) : 'Поле пустое';
        setError(problem);
        if (problem) return;
        onAdd(next);
        setValue('');
      }}
    >
      <Input
        label={label}
        placeholder={placeholder}
        value={value}
        error={error}
        onChange={(event) => {
          setValue(event.target.value);
          setError(null);
        }}
      />
      <Button type="submit">Добавить</Button>
    </form>
  );
}

const full = (items: readonly unknown[]) => (items.length >= maxItems ? `Не больше ${maxItems}: убери лишнее` : null);

function Sources() {
  const [value] = useSetting(sourcesSetting);
  if (!value) return null;
  const isOn = (name: SourceName) => !value.disabled.includes(name);
  return (
    <Part
      title="Источники"
      count={`${sourceNames.filter(isOn).length} из ${sourceNames.length}`}
      hint="Находки выключенного источника уходят из списка и возвращаются, если включить его снова."
    >
      <div className={styles.toggles}>
        {sourceNames.map((name) => (
          <Toggle
            key={name}
            label={sources[name].title}
            checked={isOn(name)}
            onChange={(on) =>
              void save(sourcesSetting, ({ disabled }) => ({
                disabled: on ? disabled.filter((other) => other !== name) : [...new Set([...disabled, name])],
              }))
            }
          />
        ))}
      </div>
    </Part>
  );
}

const channelOf = (value: string) => value.replace(/^(?:https?:\/\/)?(?:t\.me\/(?:s\/)?|@)/i, '').replace(/\/$/, '');

function Channels() {
  const [items] = useSetting(channelsSetting);
  if (!items) return null;
  return (
    <Part title="Каналы Telegram" count={String(items.length)} hint="Только открытые каналы. У каналов о Казахстане событие без места считается местным.">
      <ul className={styles.items}>
        {items.map((item, index) => (
          <Row key={item.name} title={`@${item.name}`} onRemove={() => remove(channelsSetting, item, index, 'Канал убран')}>
            <Button
              size="sm"
              aria-pressed={item.kz}
              aria-label={`Казахстан: @${item.name}`}
              className={item.kz ? styles.on : undefined}
              onClick={() =>
                void save(channelsSetting, (current) =>
                  current.map((other) => (other.name === item.name ? { ...other, kz: !other.kz } : other)),
                )
              }
            >
              Казахстан
            </Button>
          </Row>
        ))}
      </ul>
      <Add
        label="Новый канал"
        placeholder="@hackathon_kz"
        check={(value) => {
          const name = channelOf(value);
          if (!channelName.test(name)) return 'Имя канала: латинские буквы, цифры и подчёркивание, от 4 знаков';
          if (items.some((item) => item.name.toLowerCase() === name.toLowerCase())) return 'Этот канал уже есть';
          return full(items);
        }}
        onAdd={(value) => void save(channelsSetting, (current) => [...current, { name: channelOf(value), kz: false }])}
      />
    </Part>
  );
}

function Feeds() {
  const [items] = useSetting(feedsSetting);
  if (!items) return null;
  const toFeed = (url: string) => ({
    name: URL.canParse(url) ? new URL(url).hostname.replace(/^www\./, '').slice(0, 60) : '',
    url,
    pages: 2,
    notes: [],
  });
  return (
    <Part title="Ленты RSS" count={String(items.length)} hint="Адрес самой ленты, обычно он заканчивается на /feed.">
      <ul className={styles.items}>
        {items.map((item, index) => (
          <Row key={item.url} title={item.name} text={item.url} onRemove={() => remove(feedsSetting, item, index, 'Лента убрана')} />
        ))}
      </ul>
      <Add
        label="Новая лента"
        placeholder="https://example.com/feed"
        check={(value) => {
          if (!isFeed(toFeed(value))) return 'Нужен полный адрес, начиная с https://';
          if (items.some((item) => item.url === value)) return 'Эта лента уже есть';
          return full(items);
        }}
        onAdd={(value) => void save(feedsSetting, (current) => [...current, toFeed(value)])}
      />
    </Part>
  );
}

function Queries() {
  const [items] = useSetting(queriesSetting);
  if (!items) return null;
  return (
    <Part title="Запросы веб-поиска" count={String(items.length)} hint="Вместо {year} подставится год, за который идёт поиск.">
      <ul className={styles.items}>
        {items.map((item, index) => (
          <Row key={item} title={item} onRemove={() => remove(queriesSetting, item, index, 'Запрос убран')} />
        ))}
      </ul>
      <Add
        label="Новый запрос"
        placeholder="хакатон Алматы {year}"
        check={(value) => {
          if (value.length > 200) return 'Не длиннее 200 знаков';
          return items.includes(value) ? 'Этот запрос уже есть' : full(items);
        }}
        onAdd={(value) => void save(queriesSetting, (current) => [...current, value])}
      />
    </Part>
  );
}

function Major() {
  const [value] = useSetting(majorSetting);
  const [prize, setPrize] = useState<string | null>(null);
  if (!value) return null;
  const { events, prizeUsd } = value;
  const setEvents = (change: (events: string[]) => string[]) =>
    void save(majorSetting, (current) => ({ ...current, events: change(current.events) }));
  const parsed = prize === null ? prizeUsd : Number(prize.replace(/\s/g, ''));
  const valid = Number.isInteger(parsed) && parsed >= 0 && parsed <= 1_000_000_000 && prize?.trim() !== '';
  return (
    <Part
      title="Масштабные события"
      count={String(events.length)}
      hint="Событие за рубежом попадает в «Масштабные», если в названии есть одно из этих имён или приз не меньше указанного."
    >
      <Input
        label="Приз от, в долларах"
        inputMode="numeric"
        className={styles.prize}
        value={prize ?? String(prizeUsd)}
        error={valid ? null : 'Нужно целое число'}
        onChange={(event) => setPrize(event.target.value)}
        onBlur={() => {
          if (valid && parsed !== prizeUsd) void save(majorSetting, (current) => ({ ...current, prizeUsd: parsed }));
          if (valid) setPrize(null);
        }}
      />
      <ul className={styles.chips}>
        {events.map((name) => (
          <li key={name}>
            <span>{name}</span>
            <IconButton
              size="sm"
              icon={Trash2}
              label={`Убрать «${name}»`}
              onClick={() => setEvents((current) => current.filter((other) => other !== name))}
            />
          </li>
        ))}
      </ul>
      <Add
        label="Новое имя"
        placeholder="Imagine Cup"
        check={(name) => {
          if (name.length > 80) return 'Не длиннее 80 знаков';
          if (events.length >= 200) return 'Не больше 200: убери лишнее';
          return events.includes(name) ? 'Это имя уже есть' : null;
        }}
        onAdd={(name) => setEvents((current) => [...current, name])}
      />
    </Part>
  );
}

/** Что и где искать. Синхронизируется между устройствами. */
export default function ContestsSection() {
  return (
    <div>
      <Sources />
      <Channels />
      <Feeds />
      <Queries />
      <Major />
    </div>
  );
}
