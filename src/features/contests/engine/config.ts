import type { SourceName } from './sources';

export interface FeedConfig {
  name: string;
  url: string;
  pages: number;
  notes: string[];
}

export interface ContestConfig {
  disabledSources: SourceName[];
  /** Публичные каналы без `@`. */
  telegramChannels: string[];
  /** Каналы о Казахстане: событие без указания места считается местным. */
  kzChannels: string[];
  telegramPages: number;
  telegramMaxAgeDays: number;
  devpostPages: number;
  feeds: FeedConfig[];
  majorPrizeUsd: number;
  majorEvents: string[];
  /** `{year}` заменяется на год сезона. */
  searchQueries: string[];
  /** Сайты, которые читаются напрямую или не нужны в поиске. */
  searchSkipHosts: string[];
}

/** Начальные значения из config.json скрипта владельца. */
export const defaultConfig: ContestConfig = {
  disabledSources: [],
  telegramChannels: ['hackathon_kz', 'astana_hub', 'codenrock', 'hackathons', 'vsekonkursy'],
  kzChannels: ['hackathon_kz', 'astana_hub'],
  telegramPages: 5,
  telegramMaxAgeDays: 60,
  devpostPages: 12,
  feeds: [
    { name: 'Все конкурсы', url: 'https://vsekonkursy.ru/feed', pages: 4, notes: ['проверь, берут ли из Казахстана'] },
    { name: 'Contest Watchers', url: 'https://www.contestwatchers.com/feed/', pages: 3, notes: [] },
    { name: 'Opportunities Circle', url: 'https://www.opportunitiescircle.com/feed/', pages: 2, notes: [] },
    { name: 'Opportunities for Youth', url: 'https://opportunitiesforyouth.org/feed/', pages: 2, notes: [] },
    { name: 'OYA Opportunities', url: 'https://oyaop.com/feed/', pages: 2, notes: [] },
  ],
  majorPrizeUsd: 10_000,
  majorEvents: [
    'ETHGlobal', 'HackMIT', 'TreeHacks', 'PennApps', 'Hack the North', 'CalHacks', 'LA Hacks', 'nwHacks', 'McHacks',
    'UofTHacks', 'DeveloperWeek', 'DevNetwork', 'ETHDenver', 'Junction', 'Hult Prize', 'Imagine Cup', 'MIT',
    'Web Summit', 'Slush', 'GITEX', 'Startup World Cup', 'EU-Startups', 'ICPC', 'World Robot Olympiad', 'RoboCup',
    'FIRST Global', 'ISEF', 'GENIUS Olympiad', 'NASA', 'CERN',
  ],
  searchQueries: [
    'хакатон Казахстан {year} регистрация',
    'хакатон Алматы Астана {year} участие команда',
    'олимпиада студентов Казахстан {year} регистрация',
    'республиканский конкурс проектов школьников Казахстан {year}',
    'питч конкурс стартапов Казахстан {year} заявка',
    'кейс чемпионат Казахстан {year} студенты регистрация',
    'байқау жарыс Қазақстан {year} тіркелу',
    'international student competition {year} online apply deadline',
    'startup pitch competition {year} students apply online',
  ],
  searchSkipHosts: [
    'hackathon.kz', 'stavleak.com', 'olymphack.kz', 'devpost.com', 'devfolio.co', 'unstop.com', 'mlh.io', 'mlh.com',
    'ctftime.org', 'codeforces.com', 'zindi.africa', 'drivendata.org', 'vsekonkursy.ru', 'wikipedia.org', 'youtube.com',
    'pinterest.com',
  ],
};
