/**
 * Буквы всех алфавитов, цифры и подчёркивание: `\w` в JavaScript знает только латиницу.
 * Диапазоны крупные намеренно: точный `\p{L}\p{N}` делает поиск вдвое медленнее.
 */
export const wordChars = String.raw`0-9A-Z_a-zªµºÀ-ÖØ-öø-ʯ\u0370-\u1fff\u3040-\ud7ff`;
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
