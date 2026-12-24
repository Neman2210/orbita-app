import { ArrowUp, Check, Mic, Square, Undo2 } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { Button, Dialog, IconButton, Textarea } from '@/design';
import { cx } from '@/lib/cx';
import { useIsPhone } from '@/lib/useMediaQuery';
import styles from './AssistantWindow.module.css';
import { useAssistant, type Message } from './useAssistant';
import { useSpeech, type SpeechState } from './useSpeech';

const examples = ['Встреча в понедельник в 9 утра', 'Заметка: идея для ролика', 'Привычка зарядка по будням'];

const voiceText: Record<SpeechState, string> = {
  idle: '',
  opening: 'Открываю голосовой ввод Windows, пара секунд…',
  listening: 'Слушаю…',
  finishing: 'Дописываю сказанное…',
};

/** На iPhone клавиатура лежит поверх страницы и не меняет её высоту: место под неё считаем сами. */
function useKeyboardSpace() {
  useEffect(() => {
    const viewport = window.visualViewport;
    const root = document.documentElement;
    if (!viewport) return;
    const measure = () => {
      const covered = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
      root.style.setProperty('--assistant-keyboard', `${Math.round(covered)}px`);
      root.style.setProperty('--assistant-height', `${Math.round(viewport.height)}px`);
    };
    measure();
    viewport.addEventListener('resize', measure);
    viewport.addEventListener('scroll', measure);
    return () => {
      viewport.removeEventListener('resize', measure);
      viewport.removeEventListener('scroll', measure);
      root.style.removeProperty('--assistant-keyboard');
      root.style.removeProperty('--assistant-height');
    };
  }, []);
}

export default function AssistantWindow({ onClose }: { onClose: () => void }) {
  const chat = useAssistant();
  const { messages, question, isBusy, text, setText } = chat;
  const field = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const isPhone = useIsPhone();
  const navigate = useNavigate();
  const speech = useSpeech({ field, text, setText, onProblem: chat.tell });
  useKeyboardSpace();

  useEffect(() => field.current?.focus(), []);
  useLayoutEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [messages, isBusy]);

  const go = (path: string) => {
    onClose();
    void navigate(path);
  };
  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (isBusy || !text.trim()) return;
    speech?.finish();
    void chat.send(text);
    field.current?.focus();
  };
  // Кнопка варианта исчезает после нажатия. На телефоне фокус в поле поднял бы клавиатуру.
  const keepFocus = () => (isPhone ? log.current : field.current)?.focus();

  const lastQuestion = messages.findLast((message) => message.question && message.question === question);

  return (
    <Dialog open onClose={onClose} title="Записать" className={styles.window}>
      <div className={styles.chat}>
        <div ref={log} role="log" aria-live="polite" aria-label="Разговор" aria-busy={isBusy} tabIndex={-1} className={styles.log}>
          {messages.length === 0 && (
            <div className={styles.intro}>
              <p>Напиши обычными словами, и запись появится в нужном разделе. Если что-то неясно, переспрошу.</p>
              <ul>
                {examples.map((example) => (
                  <li key={example}>
                    <button
                      type="button"
                      onClick={() => {
                        setText(example);
                        field.current?.focus();
                      }}
                    >
                      {example}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {messages.map((message) => (
            <Bubble
              key={message.id}
              message={message}
              isActive={message === lastQuestion && !isBusy}
              onPick={(value) => {
                if (!message.question) return;
                void chat.pick(message.question, value);
                keepFocus();
              }}
              onUndo={() => {
                if (message.added) void chat.revert(message.id, message.added);
                keepFocus();
              }}
              onOpen={go}
            />
          ))}
          {isBusy && <p className={styles.thinking}>Думаю…</p>}
        </div>
        <p role="status" className={cx(styles.voice, (!speech || speech.state === 'idle') && 'visually-hidden')}>
          {speech ? voiceText[speech.state] : ''}
        </p>
        <form className={styles.form} onSubmit={submit}>
          <Textarea
            label="Что записать"
            hideLabel
            ref={field}
            rows={1}
            className={styles.field}
            placeholder={question ? 'Ответь или выбери вариант' : 'Встреча в пятницу в 15:00'}
            value={text}
            maxLength={600}
            enterKeyHint="send"
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
              event.preventDefault();
              submit();
            }}
          />
          {speech && (
            <IconButton
              icon={speech.state === 'listening' ? Square : Mic}
              label={speech.state === 'listening' ? 'Закончить диктовку' : 'Сказать голосом'}
              active={speech.state !== 'idle'}
              aria-disabled={speech.state === 'opening' || speech.state === 'finishing'}
              onClick={speech.toggle}
            />
          )}
          {isBusy ? (
            <IconButton icon={Square} label="Остановить" onClick={chat.stop} />
          ) : (
            <IconButton type="submit" icon={ArrowUp} label="Отправить" className={styles.send} disabled={!text.trim()} />
          )}
        </form>
      </div>
    </Dialog>
  );
}

interface BubbleProps {
  message: Message;
  /** Вопрос ещё ждёт ответа: у прежних вариантов кнопок нет. */
  isActive: boolean;
  onPick: (value: string) => void;
  onUndo: () => void;
  onOpen: (path: string) => void;
}

function Bubble({ message, isActive, onPick, onUndo, onOpen }: BubbleProps) {
  const { from, text, question, added, isUndone, needsKey } = message;
  return (
    <div className={cx(styles.bubble, from === 'me' && styles.mine)}>
      {from === 'me' && <span className="visually-hidden">Ты: </span>}
      <p>{isUndone ? 'Отменено' : text}</p>
      {added && (
        <ul className={cx(styles.added, isUndone && styles.undone)}>
          {added.map((item) => (
            <li key={item.id}>
              {isUndone ? <Undo2 size={16} aria-hidden /> : <Check size={16} aria-hidden />}
              <div>
                <strong>{item.title}</strong>
                <span>{item.details}</span>
                {!isUndone && (
                  <button type="button" className={styles.link} onClick={() => onOpen(item.path)}>
                    Открыть: {item.place}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {added && !isUndone && (
        <Button size="sm" icon={Undo2} onClick={onUndo}>
          Отменить
        </Button>
      )}
      {isActive && question && question.options.length > 0 && (
        <div role="group" aria-label="Варианты ответа" className={styles.options}>
          {question.options.map(({ label, value }) => (
            <Button key={value} size="sm" onClick={() => onPick(value)}>
              {label}
            </Button>
          ))}
        </div>
      )}
      {needsKey && (
        <Button size="sm" onClick={() => onOpen('/settings')}>
          Открыть настройки
        </Button>
      )}
    </div>
  );
}
