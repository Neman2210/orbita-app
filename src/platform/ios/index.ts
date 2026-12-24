import { App } from '@capacitor/app';
import type { ActionResult, HttpRequest, OpenTarget, Platform, SpeechEvents } from '../types';
import { onWidgetLink } from './links';
import { campusMessages, failureOf, loginMessages, openMessages, speechMessages, type ProblemCode } from './messages';
import { native, type NativeResult } from './native';
import { decodePage } from './text';

const isKeychainReady = async () => (await native.secretsAvailable()).value;
/** Если подпись лишила приложение связки ключей, ключ живёт до выхода, `isPersistent` об этом предупреждает. */
const memory = new Map<string, string>();

async function open(target: OpenTarget): Promise<ActionResult> {
  if (!target.url) {
    return { ok: false, reason: 'unsupported', message: 'Для этого ярлыка нет ссылки для iPhone.' };
  }
  const result = await native.open({ url: target.url });
  return result.ok ? result : failureOf(result, openMessages);
}

/** Сигнал через мост не передать, поэтому запрос получает id, а отмена становится вызовом `httpCancel`. */
async function request({ signal, ...input }: HttpRequest) {
  if (signal?.aborted) return failureOf({ code: 'cancelled' });
  const id = crypto.randomUUID();
  const cancel = () => void native.httpCancel({ id });
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    const result = await native.httpRequest({ id, ...input });
    if (!result.ok) return failureOf(result);
    return { ...result, body: decodePage(result.body, result.contentType) };
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
}

/** Итог приходит один раз, что бы ни ответил телефон. */
function listen(events: SpeechEvents): () => void {
  const id = crypto.randomUUID();
  let isDone = false;
  const finish = (report: () => void) => {
    if (isDone) return;
    isDone = true;
    report();
  };
  const fail = (code: ProblemCode) => finish(() => events.onFail(failureOf({ code }, speechMessages)));
  native
    .speechStart({ id }, (event) => {
      if (isDone) return;
      // Без события приходит только ошибка самого моста.
      if (!event) fail('failed');
      else if (event.type === 'text') events.onText(event.text);
      else if (event.type === 'end') finish(() => events.onEnd(event.text));
      else fail(event.code);
    })
    .catch(() => fail('failed'));
  return () => {
    if (!isDone) native.speechStop({ id }).catch(() => fail('failed'));
  };
}

/** Сборный виджет «Мой день», `kind` в ios/App/Widgets/BoardWidget.swift. Заметки показывает только он. */
export const boardWidget = 'app.orbita.board';

const loginResult = (result: NativeResult) => (result.ok ? result : failureOf(result, loginMessages));

export const iosPlatform: Platform = {
  kind: 'ios',
  desktop: null,
  secrets: {
    isPersistent: isKeychainReady,
    get: async (key) => memory.get(key) ?? ((await isKeychainReady()) ? (await native.secretGet({ key })).value : null),
    async set(key, value) {
      if (await isKeychainReady()) {
        await native.secretSet({ key, value });
        memory.delete(key);
      } else {
        memory.set(key, value);
      }
    },
    async delete(key) {
      memory.delete(key);
      if (await isKeychainReady()) await native.secretDelete({ key });
    },
  },
  campus: {
    available: true,
    openLogin: async () => loginResult(await native.campusLogin()),
    async get(path) {
      const result = await native.campusGet({ path });
      return result.ok ? result : failureOf(result, campusMessages);
    },
    logout: async () => loginResult(await native.campusLogout()),
  },
  http: { available: true, request },
  speech: { kind: 'listen', listen },
  openTarget: open,
  phoneWidgets: {
    async publish(snapshot, settled) {
      const result = await native.widgetsPublish({ snapshot, settled: [...settled] });
      return result.ok ? result : failureOf(result);
    },
    async marks() {
      const result = await native.widgetsMarks();
      if (!result.ok) throw new Error(result.code);
      return result.marks;
    },
    async showsNotes() {
      const result = await native.widgetsInstalled();
      if (!result.ok) throw new Error(result.code);
      return result.kinds.includes(boardWidget);
    },
  },
  // Окно одно, открывать раздел «в главном окне» некому.
  openSection: () => Promise.resolve(),
  onOpenSection: onWidgetLink,
  getAppVersion: async () => (await App.getInfo()).version,
};
