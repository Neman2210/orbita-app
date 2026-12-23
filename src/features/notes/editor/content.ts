import type { Node, Schema } from '@tiptap/pm/model';
import type { JsonValue } from '@/data';

/** `null` у пустой записи, как договорено в схеме. */
export const contentOf = (doc: Node): JsonValue =>
  doc.childCount === 1 && doc.firstChild?.type.name === 'paragraph' && doc.firstChild.childCount === 0
    ? null
    : hasBadNumbers(doc)
      ? withoutBadNumbers(doc.toJSON() as JsonValue)
      : (doc.toJSON() as JsonValue);

const isBadNumber = (value: unknown) => typeof value === 'number' && !Number.isFinite(value);

function hasBadNumbers(doc: Node): boolean {
  let found = false;
  doc.descendants((node) => {
    found ||= [node, ...node.marks].some(({ attrs }) => Object.values(attrs).some(isBadNumber));
    return !found;
  });
  return found;
}

/** NaN и бесконечность база не принимает целиком с записью. Без атрибута схема возьмёт значение по умолчанию. */
function withoutBadNumbers(value: JsonValue): JsonValue {
  if (Array.isArray(value)) return value.map(withoutBadNumbers);
  if (!isObject(value)) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, inner]) => !isBadNumber(inner))
      .map(([key, inner]) => [key, withoutBadNumbers(inner)]),
  );
}

/** Текст без разметки: по строке на абзац и пункт списка. */
export const plainTextOf = (doc: Node): string => doc.textBetween(0, doc.content.size, '\n', '\n').trim();

/**
 * Документ из базы. Бросает исключение, если эта версия поняла его не целиком: незнакомые узел, метку, атрибут
 * или поле сделала версия новее, и первая же правка стёрла бы их.
 */
export function parseDoc(schema: Schema, content: JsonValue): Node {
  if (content === null) return schema.topNodeType.createAndFill() ?? schema.node('doc');
  const doc = schema.nodeFromJSON(content);
  if (doc.type !== schema.topNodeType) throw new RangeError('Запись начинается не с документа');
  doc.check();
  // ProseMirror отбрасывает незнакомые атрибуты и поля молча, поэтому сверяем с тем, что он запомнил.
  const lost = findLoss(content, doc.toJSON() as JsonValue, 'doc');
  if (lost) throw new RangeError(`Незнакомое содержимое: ${lost}`);
  return doc;
}

type JsonObject = Record<string, JsonValue>;
const isObject = (value: JsonValue | undefined): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isEmpty = (value: JsonValue | undefined) =>
  value === undefined || (Array.isArray(value) ? value.length === 0 : isObject(value) && Object.keys(value).length === 0);

/** JSON с одним порядком ключей: порядок в базе ничего не значит. */
const stable = (value: JsonValue): string =>
  JSON.stringify(value, (_, inner: JsonValue) =>
    isObject(inner) ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => (a < b ? -1 : 1))) : inner,
  );

const marksOf = (node: JsonObject): JsonValue[] => (Array.isArray(node.marks) ? node.marks : []);

/** ProseMirror склеивает соседние куски текста с одинаковыми метками. Делаем то же с исходными. */
function joinText(nodes: JsonValue[]): JsonValue[] {
  const joined: JsonValue[] = [];
  for (const node of nodes) {
    const last = joined.at(-1);
    if (isObject(last) && isObject(node) && typeof last.text === 'string' && typeof node.text === 'string') {
      const look = (part: JsonObject) => stable({ ...part, text: null, marks: marksOf(part).map(stable).sort() });
      if (look(last) === look(node)) {
        joined[joined.length - 1] = { ...last, text: last.text + node.text };
        continue;
      }
    }
    joined.push(node);
  }
  return joined;
}

/**
 * Первое, что есть в исходном узле и пропало после разбора, или `null`. Добавленные значения по умолчанию не потеря:
 * в старой записи атрибута могло ещё не быть.
 */
function findLoss(source: JsonValue, kept: JsonValue | undefined, path: string): string | null {
  if (!isObject(source) || !isObject(kept)) return stable(source) === stable(kept ?? null) ? null : path;
  for (const [key, value] of Object.entries(source)) {
    const here = `${path}.${key}`;
    const after = kept[key];
    if (key === 'content' && Array.isArray(value)) {
      const children = joinText(value);
      const keptChildren = Array.isArray(after) ? after : [];
      if (children.length !== keptChildren.length) return here;
      for (const [index, child] of children.entries()) {
        const lost = findLoss(child, keptChildren[index], `${here}[${index}]`);
        if (lost) return lost;
      }
    } else if (key === 'marks' && Array.isArray(value)) {
      // Порядок меток задаёт схема.
      const rest = [...marksOf(kept)];
      if (rest.length !== value.length) return here;
      for (const mark of value) {
        const index = rest.findIndex((candidate) => findLoss(mark, candidate, here) === null);
        if (index < 0) return here;
        rest.splice(index, 1);
      }
    } else if (key === 'attrs' && isObject(value)) {
      const keptAttrs = isObject(after) ? after : {};
      const lost = Object.keys(value).find((name) => keptAttrs[name] === undefined || stable(value[name] ?? null) !== stable(keptAttrs[name]));
      if (lost) return `${here}.${lost}`;
    } else if (!isEmpty(value) && stable(value) !== stable(after ?? null)) return here;
  }
  return null;
}
