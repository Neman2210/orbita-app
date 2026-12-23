/**
 * Договор с сервером. Один и тот же у Supabase (supabase/migrations) и у тестового сервера в памяти:
 * обоих проверяет contract.ts. Здесь нет зависимостей, файл читают и e2e.
 */

export interface PushItem {
  table: string;
  /** Запись целиком, вместе с `base` и незнакомыми полями. */
  record: Readonly<Record<string, unknown>>;
}

export type RejectReason = 'too-large' | 'invalid';

export type PushAnswer =
  | { status: 'accepted' }
  /** Эту версию сервер уже принимал: повтор после потерянного ответа. */
  | { status: 'seen' }
  /**
   * Правка сделана не поверх хранимой версии. Сервер ничего не записал, даже если правка новее: иначе текст,
   * который она перекрыла, пропал бы при обрыве. Клиент сводит версии у себя и отправляет снова.
   */
  | { status: 'conflict'; current: unknown }
  | { status: 'rejected'; reason: RejectReason };

export interface PullPage {
  /** С этого места продолжать. */
  cursor: number;
  more: boolean;
  items: { table: string; record: unknown }[];
}

export interface SyncTransport {
  /** Ответы в порядке строк. Либо обработана вся пачка, либо исключение `SyncError`. */
  push(items: readonly PushItem[]): Promise<PushAnswer[]>;
  pull(after: number): Promise<PullPage>;
}

/** Пределы сервера. Размер в байтах UTF-8. */
export const limits = { items: 200, recordBytes: 1_000_000, batchBytes: 6_000_000 } as const;

export type SyncProblem =
  | 'offline'
  /** Сессия закончилась. */
  | 'expired'
  /** В проекте нет таблиц и функций «Орбиты». */
  | 'setup'
  /** Адрес или ключ не подходят. */
  | 'project'
  | 'credentials'
  | 'busy'
  | 'server'
  /** Не записалось на само устройство. */
  | 'device';

/** Текст для владельца. Ответ сервера целиком сюда не кладём: в нём могут быть данные. */
export const problemText: Record<SyncProblem, string> = {
  offline: 'Нет связи с сервером. Данные на устройстве, отправятся сами, когда связь появится.',
  expired: 'Вход закончился. Войди ещё раз, данные на месте.',
  setup: 'В проекте Supabase нет таблиц «Орбиты». Выполни в нём файл миграции: шаг 2 инструкции.',
  project: 'Проект не принял ключ. Скопируй адрес и публичный ключ из одного и того же проекта.',
  credentials: 'Почта или пароль не подошли. Если они верные, проверь, что пользователь в Supabase подтверждён.',
  busy: 'Слишком много попыток подряд. Подожди несколько минут.',
  server: 'Сервер ответил ошибкой. Попробуй позже. Если не проходит, открой проект в Supabase: он мог быть приостановлен.',
  device: 'Не получилось записать данные на устройство. Проверь, есть ли свободное место, и попробуй ещё раз.',
};

export const rejectText: Record<RejectReason, string> = {
  'too-large': 'запись больше 1 МБ, раздели её на части',
  invalid: 'сервер не принял формат записи, обнови приложение и миграцию',
};

export class SyncError extends Error {
  readonly problem: SyncProblem;
  constructor(problem: SyncProblem) {
    super(problemText[problem]);
    this.name = 'SyncError';
    this.problem = problem;
  }
}

export const byteLength = (text: string): number => new TextEncoder().encode(text).length;
