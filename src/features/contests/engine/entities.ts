/** Имена HTML 4 по порядку кодов: в работнике нет DOMParser, а полная таблица HTML 5 заняла бы 30 КБ. */
const latin1 =
  'nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest ' +
  'Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig ' +
  'agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml';
/** Эти имена браузеры понимают и без точки с запятой. */
const legacy = new Map<string, string>([
  ...latin1.split(' ').map((name, index): [string, string] => [name, String.fromCharCode(160 + index)]),
  ...Object.entries({ amp: '&', lt: '<', gt: '>', quot: '"', AMP: '&', LT: '<', GT: '>', QUOT: '"', COPY: '©', REG: '®' }),
]);
const named = new Map<string, string>([
  ...legacy,
  ...Object.entries({
    apos: "'", ndash: '–', mdash: '—', horbar: '―', lsquo: '‘', rsquo: '’', sbquo: '‚', ldquo: '“', rdquo: '”',
    bdquo: '„', dagger: '†', Dagger: '‡', bull: '•', hellip: '…', permil: '‰', prime: '′', Prime: '″', lsaquo: '‹',
    rsaquo: '›', euro: '€', trade: '™', numero: '№', larr: '←', uarr: '↑', rarr: '→', darr: '↓', harr: '↔',
    minus: '−', infin: '∞', asymp: '≈', ne: '≠', le: '≤', ge: '≥', check: '✓', star: '☆', starf: '★', hearts: '♥',
    ensp: '\u2002', emsp: '\u2003', thinsp: '\u2009', zwnj: '\u200c', zwj: '\u200d', NewLine: '\n', Tab: '\t',
    num: '#', excl: '!', quest: '?', colon: ':', semi: ';', comma: ',', period: '.', lpar: '(', rpar: ')',
    lsqb: '[', rsqb: ']', lbrack: '[', rbrack: ']', sol: '/', bsol: '\\', lowbar: '_', plus: '+', equals: '=',
    percnt: '%', dollar: '$', commat: '@', ast: '*', hyphen: '‐', dash: '‐', verbar: '|', vert: '|', grave: '`',
    lcub: '{', rcub: '}', Hat: '^',
  }),
]);
const longestLegacy = 6;
/** Коды 128–159 сайты пишут в кодировке Windows, стандарт HTML велит читать их так же. */
const windows1252 = '€\x81‚ƒ„…†‡ˆ‰Š‹Œ\x8dŽ\x8f\x90‘’“”•–—˜™š›œ\x9džŸ';

function fromCode(code: number): string {
  if (code >= 128 && code < 160) return windows1252[code - 128] ?? '';
  if (code === 0 || code > 0x10ffff || (code >= 0xd800 && code < 0xe000)) return '\ufffd';
  return code < 32 && ![9, 10, 13].includes(code) ? '' : String.fromCodePoint(code);
}

const entity = /&(?:#(\d{1,8})|#[xX]([\da-fA-F]{1,8})|([a-zA-Z][a-zA-Z\d]{1,31}))(;?)/g;

/** `&amp;`, `&#8211;`, `&laquo;` в символы, один проход. */
export function unescapeHtml(text: string): string {
  if (!text.includes('&')) return text;
  return text.replace(entity, (whole, decimal?: string, hex?: string, name?: string, end?: string) => {
    if (decimal) return fromCode(Number(decimal));
    if (hex) return fromCode(parseInt(hex, 16));
    if (!name) return whole;
    const known = end ? named.get(name) : undefined;
    if (known !== undefined) return known;
    for (let length = Math.min(name.length, longestLegacy); length > 1; length--) {
      const value = legacy.get(name.slice(0, length));
      if (value !== undefined) return value + name.slice(length) + (end ?? '');
    }
    return whole;
  });
}

/** В адресе `?a=1&copy=2` нет сущностей: без точки с запятой имя раскрывается только в тексте. */
export const unescapeAttribute = (value: string): string =>
  value.includes('&') ? value.replace(/&(?:#\d{1,8}|#[xX][\da-fA-F]{1,8}|[a-zA-Z][a-zA-Z\d]{1,31});/g, unescapeHtml) : value;
