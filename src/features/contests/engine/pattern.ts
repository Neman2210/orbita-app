/**
 * Буквы всех алфавитов, цифры и подчёркивание, как `\w` в Python: в JavaScript он знает только латиницу.
 * Диапазоны крупные намеренно: точный `\p{L}\p{N}` делает поиск вдвое медленнее. Вторая строка это
 * дроби, римские цифры и цифры в кружках, третья полноширинные буквы, четвёртая стилизованные (𝗛𝗮𝗰𝗸).
 * Знаков вроде №, ™ и эмодзи здесь нет.
 */
export const wordChars = [
  String.raw`0-9A-Z_a-zªµºÀ-ÖØ-öø-ˁˆ-ˑˠ-ˤ\u0370-\u1fff\u2c00-\u2dde\u3005-\u3007\u3040-\ud7ff`,
  String.raw`²³¹¼-¾\u2070-\u2079\u2080-\u2089\u2090-\u209cℂℊ-ℓℕℙ-ℝℤℨ\u212a-ℭℯ-ℹ\u2150-\u2189\u2460-\u249b\u24ea-\u24ff\u2776-\u2793`,
  String.raw`\uf900-\ufb06\ufb1d-\ufdfb\ufe70-\ufefc\uff10-\uff19\uff21-\uff3a\uff41-\uff5a\uff66-\uffdc`,
  String.raw`\u{10000}-\u{1cfff}\u{1d400}-\u{1d7ff}\u{1df00}-\u{1efff}\u{1f100}-\u{1f10c}\u{20000}-\u{323af}`,
].join('');
/** Предел длины слова: без него шаблон вида `срок\w* подачи` на строке без пробелов работает квадратично. */
const quantifiers: Record<string, string> = { '': '', '*': '{0,40}', '+': '{1,40}' };

/**
 * Регулярное выражение, где `\b`, `\w` и `\W` понимают русские и казахские буквы.
 * `\b` перед буквой, цифрой или скобкой это начало слова, в остальных местах конец.
 * Внутри `[...]` из них можно писать только `\w`.
 */
export function pattern(source: string, flags = 'iu'): RegExp {
  let inClass = false;
  const translated = source.replace(/\\w([*+]?)|\\.|[[\]]/gsu, (token: string, ...rest: unknown[]) => {
    const quantifier = typeof rest[0] === 'string' ? rest[0] : '';
    const after = source.slice(Number(rest[1]) + token.length);
    if (token === '[' || token === ']') {
      inClass = token === '[';
      return token;
    }
    if (inClass) {
      if (token === '\\b' || token === '\\W') throw new Error(`${token} внутри [...] не поддерживается`);
      return token.startsWith('\\w') ? wordChars + quantifier : token;
    }
    if (token === '\\b') return /^(?:[\p{L}\d(]|\\[wd])/u.test(after) ? `(?<![${wordChars}])` : `(?![${wordChars}])`;
    if (token === '\\W') return `[^${wordChars}]`;
    return token.startsWith('\\w') ? `[${wordChars}]${quantifiers[quantifier] ?? ''}` : token;
  });
  return new RegExp(translated, flags);
}

export const escapePattern = (text: string) => text.replace(/[\\^$.*+?()[\]{}|/]/g, String.raw`\$&`);
