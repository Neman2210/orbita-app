import { MessageCircle } from 'lucide-react';
import { Component, lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { showToast } from '@/design';

/** Окно с правилами грузится при первом открытии: в стартовом JS только кнопка. */
const load = () => import('./AssistantWindow');

/** Чат не загрузился: остальное приложение продолжает работать, а следующее нажатие пробует снова. */
class Guard extends Component<{ onFail: () => void; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  override componentDidCatch() {
    showToast({ tone: 'danger', text: 'Чат не открылся. Попробуй ещё раз.' });
    this.props.onFail();
  }
  override render() {
    return this.state.failed ? null : this.props.children;
  }
}

/** Кнопка мини-чата в оболочке. `caption`: подпись под значком в нижнем меню телефона. */
export function AssistantButton({ className, caption }: { className?: string; caption?: string }) {
  const [open, setOpen] = useState(false);
  const [Window, setWindow] = useState(() => lazy(load));

  useEffect(() => {
    // По месту клавиши, а не по букве: в русской раскладке это «Л».
    const onKey = (event: KeyboardEvent) => {
      if (event.code !== 'KeyK' || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      event.preventDefault();
      if (!document.querySelector('dialog[open]')) setOpen(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <>
      <button
        type="button"
        className={className}
        aria-label="Чат: записать словами"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-keyshortcuts="Control+K"
        title={caption ? undefined : 'Записать словами (Ctrl+K)'}
        onPointerEnter={() => void load().catch(() => undefined)}
        onClick={() => setOpen(true)}
      >
        <MessageCircle size={caption ? 21 : 19} strokeWidth={2} aria-hidden />
        {caption && <span>{caption}</span>}
      </button>
      {/* Кнопка стоит в шапке или меню, а окно частью их быть не должно. */}
      {open && createPortal(
        <Guard
          onFail={() => {
            setOpen(false);
            setWindow(() => lazy(load));
          }}
        >
          <Suspense fallback={null}>
            <Window onClose={() => setOpen(false)} />
          </Suspense>
        </Guard>,
        document.body,
      )}
    </>
  );
}
