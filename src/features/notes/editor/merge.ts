import type { Node, Slice } from '@tiptap/pm/model';
import { TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Transform } from '@tiptap/pm/transform';

interface Range {
  from: number;
  to: number;
}

interface Change extends Range {
  slice: Slice;
}

/** Один изменённый участок между двумя документами. */
function diff(before: Node, after: Node): Change | null {
  const from = before.content.findDiffStart(after.content);
  const end = before.content.findDiffEnd(after.content);
  if (from === null || !end) return null;
  // При повторах («аа» и «ааа») конец может оказаться раньше начала.
  const overlap = Math.max(0, from - Math.min(end.a, end.b));
  return { from, to: end.a + overlap, slice: after.slice(from, end.b + overlap) };
}

/** Как стоят два участка одного текста. `same`: обе стороны только вставили, и в одно место. */
function placement(own: Range, other: Range): 'own first' | 'other first' | 'same' | null {
  if (own.from === own.to && other.from === other.to && own.from === other.from) return 'same';
  if (own.to <= other.from) return 'own first';
  return other.to <= own.from ? 'other first' : null;
}

const replace = (doc: Node, { from, to, slice }: Change, shift = 0): Node =>
  new Transform(doc).replace(from + shift, to + shift, slice).doc;

/**
 * Две независимые правки одного документа: остаются обе. Вставки в одно место встают рядом, своя первой,
 * чтобы набираемое слово не разрывалось. `null`: обе стороны переделали один участок, сами не сведём.
 */
export function mergeDocs(base: Node, mine: Node, theirs: Node): Node | null {
  if (theirs.eq(base) || theirs.eq(mine)) return mine;
  if (mine.eq(base)) return theirs;
  const own = diff(base, mine);
  const other = diff(base, theirs);
  const place = own && other && placement(own, other);
  if (!place) return null;
  const [ownGrowth, otherGrowth] = [mine, theirs].map((doc) => doc.content.size - base.content.size) as [number, number];
  try {
    const merged = replace(theirs, own, place === 'other first' ? otherGrowth : 0);
    merged.check();
    if (place === 'same') {
      // Ни одна буква не пропала при подгонке куска.
      return merged.content.size === mine.content.size + otherGrowth && merged.textContent.length === mine.textContent.length + theirs.textContent.length - base.textContent.length
        ? merged
        : null;
    }
    // Порядок правок не должен влиять на итог, иначе слияние что-то исказило.
    return merged.eq(replace(mine, other, place === 'own first' ? ownGrowth : 0)) ? merged : null;
  } catch {
    return null;
  }
}

function diffText(before: string, after: string): Range & { text: string } {
  const shorter = Math.min(before.length, after.length);
  let from = 0;
  while (from < shorter && before[from] === after[from]) from++;
  let tail = 0;
  while (tail < shorter - from && before.at(-1 - tail) === after.at(-1 - tail)) tail++;
  return { from, to: before.length - tail, text: after.slice(from, after.length - tail) };
}

/** То же для названия. */
export function mergeTitles(base: string, mine: string, theirs: string): string | null {
  if (theirs === base || theirs === mine) return mine;
  if (mine === base) return theirs;
  const own = diffText(base, mine);
  const other = diffText(base, theirs);
  const place = placement(own, other);
  if (!place) return null;
  const [first, second] = place === 'other first' ? [other, own] : [own, other];
  return base.slice(0, first.from) + first.text + base.slice(first.to, second.from) + second.text + base.slice(second.to);
}

/** Приводит редактор к документу, меняя только отличие: курсор и выделение остаются на своём тексте. */
export function showDoc(state: EditorState, target: Node): Transaction {
  // Узлы чужой схемы редактор не вставил бы, и текст стал бы пустым.
  if (state.schema !== target.type.schema) throw new Error('Документ из другого редактора');
  const change = diff(state.doc, target);
  if (!change) return state.tr;
  const { from, to, slice } = change;
  const exact = state.tr.replace(from, to, slice);
  if (exact.doc.eq(target)) {
    const { empty, head } = state.selection;
    // Чужая вставка ровно у курсора встаёт после него: слово, которое набирают, не разрывается.
    return empty && head === from && from === to && exact.doc.resolve(from).parent.inlineContent
      ? exact.setSelection(TextSelection.create(exact.doc, from))
      : exact;
  }
  const whole = state.tr.replaceWith(0, state.doc.content.size, target.content);
  const position = Math.min(state.selection.head, whole.doc.content.size);
  return whole.setSelection(TextSelection.near(whole.doc.resolve(position)));
}
