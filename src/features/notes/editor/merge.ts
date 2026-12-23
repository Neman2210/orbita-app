import type { Node, Slice } from '@tiptap/pm/model';
import { TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Transform } from '@tiptap/pm/transform';

interface Change {
  from: number;
  to: number;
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

const replace = (doc: Node, { from, to, slice }: Change, shift = 0): Node =>
  new Transform(doc).replace(from + shift, to + shift, slice).doc;

/**
 * Две независимые правки одного документа. Участки не соприкасаются: остаются обе.
 * `null`: правили одно и то же место, автоматически не свести.
 */
export function mergeDocs(base: Node, mine: Node, theirs: Node): Node | null {
  if (theirs.eq(base) || theirs.eq(mine)) return mine;
  if (mine.eq(base)) return theirs;
  const own = diff(base, mine);
  const other = diff(base, theirs);
  if (!own || !other) return null;
  const ownFirst = own.to < other.from;
  if (!ownFirst && other.to >= own.from) return null;
  try {
    const merged = replace(mine, other, ownFirst ? mine.content.size - base.content.size : 0);
    const reverse = replace(theirs, own, ownFirst ? 0 : theirs.content.size - base.content.size);
    merged.check();
    // Порядок правок не должен влиять на итог, иначе слияние что-то исказило.
    return merged.eq(reverse) ? merged : null;
  } catch {
    return null;
  }
}

/** Приводит редактор к документу, меняя только отличие: курсор и выделение остаются на своём тексте. */
export function showDoc(state: EditorState, target: Node): Transaction {
  // Узлы чужой схемы редактор не вставил бы, и текст стал бы пустым.
  if (state.schema !== target.type.schema) throw new Error('Документ из другого редактора');
  const change = diff(state.doc, target);
  if (!change) return state.tr;
  const { from, to, slice } = change;
  const exact = state.tr.replace(from, to, slice);
  if (exact.doc.eq(target)) return exact;
  const whole = state.tr.replaceWith(0, state.doc.content.size, target.content);
  const position = Math.min(state.selection.head, whole.doc.content.size);
  return whole.setSelection(TextSelection.near(whole.doc.resolve(position)));
}
