import { pattern } from './pattern';

const types: readonly (readonly [name: string, source: string])[] = [
  ['Геймджем', String.raw`game\s?-?jam|гейм\s?-?джем|\bjam\b`],
  ['CTF', String.raw`\bctf\b|capture the flag`],
  [
    'Хакатон',
    String.raw`хакатон|хакатх?он|hack-?a-?thon|\bhack|hacks?\b|datathon|дататон|buildathon|ideathon|идеатон|\w+athon\b`,
  ],
  ['Олимпиада', String.raw`олимпиад|olympiad|\bкенгуру\b`],
  ['Питч / стартап', String.raw`pitch|питч|startup|стартап|accelerator|акселерат|demo day|founder|venture`],
  [
    'Конкурс',
    String.raw`конкурс|competition|contest|challenge|челлендж|чемпионат|championship|турнир|tournament|\bcup\b|` +
      String.raw`award|\bпреми[яюи]\b|\bprize\b|байқау|фестивал|festival|robocon|соревнован`,
  ],
];
const typePatterns = types.map(([name, source]) => ({ name, test: pattern(source) }));

export const contestWords = pattern(types.map(([, source]) => source).join('|'));
/** Приглашение участвовать, а не рассказ о событии. */
export const callWords = pattern(
  String.raw`регистр|заявк|участв|участник|дедлайн|подать|подавай|при[её]м работ|register|registration|apply|deadline|` +
    String.raw`submit|join|тіркел|өтінім|қатыс`,
);
export const pastWords = pattern(
  String.raw`итоги|победител|завершился|завершилась|прош[её]л\b|прошла\b|прошли\b|состоял|стали призёр|наградили|` +
    String.raw`қорытынды|жеңімпаз|өтті\b|winners? (?:of|announced)|recap|получили .{0,30}преми|участвуют в`,
);
export const closedWords = pattern(
  String.raw`(?:набор|регистрация|при[её]м заявок)[^.\n]{0,30}(?:заверш[её]н|закрыт|окончен)|` +
    String.raw`(?:registration|applications?) (?:is |are |now )*closed|конкурс прош[её]л`,
);
export const notContestWords = pattern(
  String.raw`scholarship|fellowship|internship|стипенди|ваканси|стажировк|conference|\bcourse\b|вебинар|webinar`,
);
/** Страница со списком чужих конкурсов, а не конкурс. */
export const listingWords = pattern(
  String.raw`\b\d+\s+(?:open|best)\b|open calls|календар|calendar|competitions and prizes|deadlines ·`,
);
export const sportWords = pattern(
  String.raw`\bufc\b|\bмма\b|киберспорт|esports|футбол|football|\bбокс|хоккей|чемпионат мира|world cup`,
);
export const russiaOnlyWords = pattern(
  String.raw`граждан\w* (?:РФ|России|Российской)|всероссийск|жител\w+ (?:РФ|России)`,
);
export const kazakhstanWords = pattern(
  String.raw`казахстан|kazakhstan|қазақстан|\bастан[аеы]\b|astana|алматы|almaty|шымкент|shymkent|қарағанды|караганд|актобе|` +
    String.raw`aqtobe|\bтараз|павлодар|костана|қостанай|кызылорд|атырау|актау\b|туркестан|(?<![-\w])уральск|талгар|\.kz\b`,
);
const audiences = [
  {
    name: 'школьники',
    test: pattern(
      String.raw`школьник|\bшкольн\w+|\d\s*(?:класс|сынып)|оқушы|high.?school|middle.?school|\bteens?\b|подростк|\bk-?12\b|дет(?:ей|ск)`,
    ),
  },
  {
    name: 'студенты',
    test: pattern(
      String.raw`студент|undergraduate|postgraduate|university students?|college students?|бакалавр|магистр`,
    ),
  },
  {
    name: 'девушки',
    test: pattern(String.raw`для девушек|для женщин|women[- ]only|for (?:girls|women)|technovation girls`),
  },
];
const agePattern = pattern(
  String.raw`(?<![\d.,])(1[4-9]|2[0-5])\s?\+(?!\s?\d)|(?:от|старше|over|aged)\s+(1[4-9]|2[0-5])\s*(?:лет|years|и старше|and)`,
);

export const classify = (text: string, fallback = 'Конкурс'): string =>
  typePatterns.find(({ test }) => test.test(text))?.name ?? fallback;

export const audienceOf = (text: string): string[] =>
  audiences.filter(({ test }) => test.test(text)).map(({ name }) => name);

/** «Строго 21+» превращается в пометку «21+». */
export function ageNote(text: string): string | null {
  const match = agePattern.exec(text);
  const age = match?.[1] ?? match?.[2];
  return age ? `${age}+` : null;
}
