import { siteName } from '../../../electron/ipc/campusAddress.ts';
import type { FailReason, Failure } from '../types';

/** Коды из `ios/App/Rules/Sources/Rules/Problem.swift`. Полноту сверяет project.test.ts. */
const problems = {
  offline: ['offline', 'Нет сети.'],
  timeout: ['timeout', 'Сайт не ответил вовремя.'],
  failed: ['failed', 'Не удалось загрузить страницу.'],
  cancelled: ['cancelled', 'Запрос отменён.'],
  'too-large': ['too-large', 'Страница больше 5 МБ.'],
  'not-found': ['not-found', 'Сайт не найден.'],
  'bad-url': ['denied', 'Неверный адрес страницы.'],
  'not-https': ['denied', 'Разрешены только адреса https.'],
  credentials: ['denied', 'Адрес с логином запрещён.'],
  port: ['denied', 'Нестандартный порт запрещён.'],
  campus: ['denied', 'Кампус читается только через раздел «Кампус».'],
  local: ['denied', 'Адрес ведёт в местную сеть, запрос не отправлен.'],
  redirects: ['failed', 'Слишком много перенаправлений.'],
  encoding: ['failed', 'Сайт ответил в неизвестном сжатии.'],
  foreign: ['denied', 'Кампус отправил на чужой адрес, он не открыт.'],
  'login-unknown': ['failed', 'Кампус не ответил, вошёл ли ты. Попробуй войти ещё раз позже.'],
  logout: ['failed', 'Не удалось удалить сессию кампуса. Попробуй ещё раз.'],
  'not-installed': ['not-found', 'Приложение не установлено на этом iPhone.'],
  'mic-denied': ['denied', 'Нет доступа к микрофону. Включи его: Настройки → Приложения → Орбита → Микрофон.'],
  'mic-busy': ['failed', 'Микрофон сейчас занят. Попробуй после звонка или записи.'],
  'speech-denied': ['denied', 'Нет доступа к распознаванию речи. Включи его: Настройки → Приложения → Орбита → Распознавание речи.'],
  'speech-off': ['failed', 'Распознавание речи недоступно. Проверь, что включена диктовка: Настройки → Основные → Клавиатура.'],
  'speech-unsupported': ['unsupported', 'Этот iPhone не распознаёт русскую речь.'],
} as const satisfies Record<string, readonly [FailReason, string]>;

export type ProblemCode = keyof typeof problems;

export const problemCodes = Object.keys(problems) as ProblemCode[];

type Messages = Partial<Record<ProblemCode, string>>;

export const campusMessages: Messages = {
  timeout: 'Кампус не ответил вовремя.',
  failed: 'Не удалось прочитать кампус.',
  cancelled: 'Чтение кампуса остановлено.',
  'too-large': 'Страница кампуса слишком большая.',
};
export const loginMessages: Messages = { ...campusMessages, cancelled: 'Вход в кампус не завершён.' };
export const openMessages: Messages = {
  failed: 'iPhone не смог это открыть.',
  'bad-url': 'Такую ссылку открывать нельзя.',
};

export const speechMessages: Messages = {
  offline: 'Нет сети, а без неё этот iPhone речь не распознаёт.',
  failed: 'Не удалось распознать речь. Попробуй ещё раз.',
};

export function failureOf({ code, site }: { code: ProblemCode; site?: string }, messages: Messages = {}): Failure {
  if (code === 'foreign' && site) {
    const message = `Вместо входа кампус отправил на ${siteName(site)}. Приложение туда не переходит.`;
    return { ok: false, reason: 'denied', message };
  }
  const [reason, message] = problems[code];
  return { ok: false, reason, message: messages[code] ?? message };
}
