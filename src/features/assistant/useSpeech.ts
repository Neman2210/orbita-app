import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { getPlatform } from '@/platform';

interface Options {
  field: RefObject<HTMLTextAreaElement | null>;
  text: string;
  setText: (text: string) => void;
  onProblem: (text: string) => void;
}

/** Голос только набирает текст: отправляет его владелец. `null`: голоса на этой платформе нет. */
export function useSpeech({ field, text, setText, onProblem }: Options): { isListening: boolean; toggle: () => void; finish: () => void } | null {
  const { speech } = getPlatform();
  const [isListening, setListening] = useState(false);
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
      field.current?.focus();
      speech.openTyping().then(
        (result) => void (result.ok || onProblem(result.message)),
        () => onProblem('Не удалось открыть голосовой ввод.'),
      );
      return;
    }
    const before = text.trim();
    const session = { stop: () => undefined as void };
    const isCurrent = () => current.current === session;
    const show = (heard: string) => setText([before, heard.trim()].filter(Boolean).join(' '));
    const end = () => {
      current.current = null;
      setListening(false);
    };
    current.current = session;
    setListening(true);
    try {
      const stop = speech.listen({
        onText: (heard) => void (isCurrent() && show(heard)),
        onEnd: (heard) => {
          if (!isCurrent()) return;
          if (heard.trim()) show(heard);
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
    isListening,
    // «Закончить»: итог ещё придёт в `onEnd`.
    toggle: () => (current.current ? current.current.stop() : listen()),
    /** Отправляют, не дождавшись конца: микрофон отпускается сразу. */
    finish: () => {
      drop();
      setListening(false);
    },
  };
}
