import type { Source } from '../source';
import { codeforces } from './codeforces';
import { ctftime } from './ctftime';
import { devfolio } from './devfolio';
import { devpost } from './devpost';
import { drivendata } from './drivendata';
import { feeds } from './feeds';
import { hackclub } from './hackclub';
import { mlh } from './mlh';
import { olymphack } from './olymphack';
import { search } from './search';
import { stavleak } from './stavleak';
import { telegram } from './telegram';
import { unstop } from './unstop';
import { zindi } from './zindi';

/** Порядок важен: при склейке дублей остаётся запись из источника выше. */
export const sources = {
  stavleak, olymphack, telegram, devpost, devfolio, mlh, hackclub, ctftime, codeforces, zindi, drivendata, feeds, unstop,
  search,
} satisfies Record<string, Source>;

export type SourceName = keyof typeof sources;
export const sourceNames = Object.keys(sources) as SourceName[];
