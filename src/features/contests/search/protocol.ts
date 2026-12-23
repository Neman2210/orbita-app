import type { HttpRequest, HttpResponse, Failure } from '@/platform';
import type { IsoDate } from '@/lib/date';
import type { CollectResult, ContestConfig, ContestEvent, FoundContest, SeenState, SourceName, SourceStatus } from '../engine';

/** Сообщения между страницей и движком. Сеть есть только у страницы, поэтому запросы идут через неё. */
export type ToEngine =
  | { type: 'collect'; config: ContestConfig; only: SourceName[] }
  | { type: 'response'; id: number; answer: HttpResponse | Failure }
  | { type: 'cancel' }
  | { type: 'assemble'; input: AssembleInput };

export type FromEngine =
  /** Движок загрузился: дальше ошибка загрузки уже невозможна. */
  | { type: 'ready' }
  | { type: 'request'; id: number; request: Omit<HttpRequest, 'signal'> }
  | { type: 'progress'; status: SourceStatus }
  | { type: 'collected'; result: Collected }
  | { type: 'assembled'; result: Assembled }
  | { type: 'failed'; message: string };

export interface AssembleInput {
  /** В порядке `sourceNames`: от него зависит склейка дублей. */
  events: ContestEvent[];
  config: ContestConfig;
  today: IsoDate;
  seen: SeenState | null;
}

export type Collected = Pick<CollectResult, 'bySource' | 'status' | 'cancelled'>;
export interface Assembled {
  events: FoundContest[];
  seen: SeenState;
}
