import { github } from './github';
import type { Adapter } from './types';
import { youtube } from './youtube';

export * from './types';

/** YouTube раньше: у него узнаваемые адреса, а `owner/repo` это почти любая пара слов. */
export const adapters: readonly Adapter[] = [youtube, github];

/** `undefined`: источник добавила более новая версия приложения. */
export const adapterOf = (type: string): Adapter | undefined => adapters.find(({ id }) => id === type);

export interface SourceRef {
  type: string;
  ref: string;
}
export const sourceKey = ({ type, ref }: SourceRef): string => `${type}:${ref}`;

/** Источник из того, что вставил владелец, или причина отказа. */
export function parseSource(input: string): SourceRef | string {
  for (const adapter of adapters) {
    const ref = adapter.parse(input);
    if (ref) return { type: adapter.id, ref };
  }
  if (/youtu\.be|youtube\.com\/(watch|shorts|live|embed|playlist)/i.test(input)) {
    return 'Это ссылка на видео или плейлист. Нужна ссылка на сам канал';
  }
  if (/youtube\.com/i.test(input)) return 'Открой канал и скопируй адрес с @именем или /channel/UC…';
  return 'Нужен репозиторий GitHub (owner/repo) или канал YouTube (@имя)';
}
