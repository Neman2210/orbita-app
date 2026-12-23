import { Blend } from 'lucide-react';
import { showToast } from '@/design';
import { cycleBackground, modeTitles, useBackground } from './background';

/** Кнопка в шапке: меняет фон окна по кругу. Вне ПК её нет. */
export function BackgroundButton({ className }: { className?: string }) {
  const { supported, choice } = useBackground();
  if (!supported) return null;
  const label = `Фон окна: ${modeTitles[choice.mode].toLowerCase()}. Сменить`;
  return (
    <button
      type="button"
      className={className}
      aria-label={label}
      title={label}
      onClick={() =>
        void cycleBackground().then((problem) => {
          if (problem) showToast({ text: problem, tone: 'danger' });
        })
      }
    >
      <Blend size={19} aria-hidden />
    </button>
  );
}
