import { registerPlugin } from '@capacitor/core';
import type { HttpRequest } from '../types';
import type { ProblemCode } from './messages';

/** Ожидаемая неудача нативной части. `site`: куда вёл запрещённый переход, без пути и параметров. */
export interface NativeFailure {
  ok: false;
  code: ProblemCode;
  site?: string;
}

export interface NativePage {
  ok: true;
  status: number;
  finalUrl: string;
  contentType: string;
  body: string;
}

export type NativeResult = { ok: true } | NativeFailure;

/** `text` всегда весь текст с начала. */
export type NativeSpeechEvent = { type: 'text'; text: string } | { type: 'end'; text: string } | { type: 'fail'; code: ProblemCode };

/**
 * Свой плагин приложения, `ios/App/App/Orbita/OrbitaPlugin.swift`. Все запреты проверяет он: странице здесь
 * верить нельзя, как и в Electron. Каждый метод принимает и возвращает один объект, так устроен мост Capacitor.
 */
export interface OrbitaNative {
  open: (options: { url: string }) => Promise<NativeResult>;
  secretsAvailable: () => Promise<{ value: boolean }>;
  secretGet: (options: { key: string }) => Promise<{ value: string | null }>;
  secretSet: (options: { key: string; value: string }) => Promise<void>;
  secretDelete: (options: { key: string }) => Promise<void>;
  campusLogin: () => Promise<NativeResult>;
  /** `body` уже текст. */
  campusGet: (options: { path: string }) => Promise<NativePage | NativeFailure>;
  campusLogout: () => Promise<NativeResult>;
  /** `body` это байты в base64: кодировку страницы разбирает `text.ts`. */
  httpRequest: (options: Omit<HttpRequest, 'signal'> & { id: string }) => Promise<NativePage | NativeFailure>;
  httpCancel: (options: { id: string }) => Promise<void>;
  /** Распознавание речи. Ответов много: `text` по ходу, потом ровно один `end` или `fail`. Новый вызов завершает прежний. */
  speechStart: (options: { id: string }, listener: (event: NativeSpeechEvent | null) => void) => Promise<string>;
  /** Микрофон отпускается сразу, `end` приходит чуть позже, с последними словами. */
  speechStop: (options: { id: string }) => Promise<void>;
  /** Снимок для виджетов: кладёт в общий Keychain, убирает отметки `settled` и просит WidgetKit перерисовать. */
  widgetsPublish: (options: { snapshot: string; settled: string[] }) => Promise<NativeResult>;
  /** Отметки из виджетов, как лежат. Формат: ios/App/Rules/Sources/Rules/Widgets/WidgetMark.swift. */
  widgetsMarks: () => Promise<{ ok: true; marks: string[] } | NativeFailure>;
  /** Виды виджетов, которые владелец поставил, с повторами: `app.orbita.plan`. */
  widgetsInstalled: () => Promise<{ ok: true; kinds: string[] } | NativeFailure>;
}

export const native = registerPlugin<OrbitaNative>('Orbita');
