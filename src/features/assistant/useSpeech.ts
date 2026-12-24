import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { getPlatform } from '@/platform';

interface Options {
  field: RefObject<HTMLTextAreaElement | null>;
  text: string;
  setText: (text: string) => void;
  onProblem: (text: string) => void;
}

/** `opening`: Windows открывает голосовой ввод, до 4 секунд. `finishing`: владелец закончил, итог ещё в пути. */
export type SpeechState = 'idle' | 'opening' | 'listening' | 'finishing';

/** Голос только набирает текст: отправляет его владелец. `null`: голоса на этой платформе нет. */
export function useSpeech({ field, text, setText, onProblem }: Options): { state: SpeechState; toggle: () => void; finish: () => void } | null {
  const { speech } = getPlatform();
  const [state, setState] = useState<SpeechState>('idle');
  /** Текущее прослушивание. Чужие и запоздалые события сверяются с ним. */
  const current = useRef<{ stop: () => void } | null>(null);

  const drop = useCallback(() => {
    const session = current.current;
    current.current = null;
    session?.stop();
  }, []);
  // Окно закрыли: микрофон отпускается, а текст уже никуда не пишется.
  useEffect(() => drop, [drop]);

  if (!speech) return null;

  const listen = () => {
    if (speech.kind === 'system') {
      // Windows печатает туда, где курсор, а нажатие увело его на кнопку.
      field.current?.focus();
      const opening = { stop: () => undefined as void };
      current.current = opening;
      setState('opening');
      const settle = (problem: string | null) => {
        if (current.current !== opening) return;
        current.current = null;
        setState('idle');
        if (problem) onProblem(problem);
      };
      speech.openTyping().then(
        (result) => settle(result.ok ? null : result.message),
        () => settle('Не удалось открыть голосовой ввод.'),
      );
      return;
    }
    const before = text.trim();
    const session = { stop: () => undefined as void };
    const isCurrent = () => current.current === session;
    const show = (heard: string) => setText([before, heard.trim()].filter(Boolean).join(' '));
    const end = () => {
      current.current = null;
      setState('idle');
    };
    current.current = session;
    setState('listening');
    try {
      const stop = speech.listen({
        onText: (heard) => void (isCurrent() && show(heard)),
        onEnd: (heard) => {
          if (!isCurrent()) return;
          if (heard.trim()) show(heard);
          else onProblem('Ничего не услышал. Нажми на микрофон и скажи ещё раз.');
          end();
          field.current?.focus();
        },
        onFail: (failure) => {
          if (!isCurrent()) return;
          end();
          if (failure.reason !== 'cancelled') onProblem(failure.message);
        },
      });
      session.stop = stop;
      // Закрыли раньше, чем началось.
      if (!isCurrent()) stop();
    } catch {
      end();
      onProblem('Не удалось включить микрофон.');
    }
  };

  return {
    state,
    // «Закончить»: итог ещё придёт в `onEnd`.
    toggle: () => {
      if (state === 'idle') listen();
      else if (state === 'listening' && current.current) {
        setState('finishing');
        current.current.stop();
      }
    },
    /** Отправляют, не дождавшись конца: микрофон отпускается сразу. */
    finish: () => {
      drop();
      setState('idle');
    },
  };
}
