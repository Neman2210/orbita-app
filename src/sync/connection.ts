import type { SyncTransport } from './protocol';

export interface User {
  /** Проект и пользователь: одинаковый id в разных проектах это разные учётные записи. */
  accountId: string;
  email: string;
}

/** Проект Supabase и вход в него. */
export interface Connection {
  transport: SyncTransport;
  isPersistent(): Promise<boolean>;
  /** Сохранённый вход. `null`: нужно войти. */
  restore(): Promise<User | null>;
  /** Пароль уходит только в запрос. Сессия не сохраняется до `keep()`. */
  signIn(email: string, password: string): Promise<User>;
  keep(): Promise<void>;
  signOut(): Promise<void>;
}
