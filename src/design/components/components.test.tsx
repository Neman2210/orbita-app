import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeAll, expect, it, vi } from 'vitest';
import { Button, Checkbox, Input, Menu, SegmentedControl, showToast, SwatchPicker, Toaster, Toggle } from '@/design';
import type { SwatchName } from '@/data';

beforeAll(() => {
  // В jsdom нет popover. Настоящее поведение видно в браузере, здесь проверяем клавиатуру и роли.
  HTMLElement.prototype.showPopover = function (this: HTMLElement) {
    this.removeAttribute('popover');
  };
  HTMLElement.prototype.hidePopover = function (this: HTMLElement) {
    this.dispatchEvent(Object.assign(new Event('toggle'), { newState: 'closed' }));
  };
});

it('меню: стрелки, запуск пункта и возврат фокуса', async () => {
  const user = userEvent.setup();
  const rename = vi.fn();
  const remove = vi.fn();
  render(
    <Menu
      label="Действия"
      items={[
        { label: 'Переименовать', onSelect: rename },
        { label: 'Недоступно', onSelect: vi.fn(), disabled: true },
        { label: 'Удалить', onSelect: remove, danger: true },
      ]}
      trigger={(props) => <Button {...props}>Ещё</Button>}
    />,
  );
  const trigger = screen.getByRole('button', { name: 'Ещё' });
  await user.click(trigger);
  expect(trigger).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByRole('menuitem', { name: 'Переименовать' })).toHaveFocus();

  await user.keyboard('{ArrowDown}');
  expect(screen.getByRole('menuitem', { name: 'Удалить' })).toHaveFocus();
  await user.keyboard('{ArrowDown}');
  expect(screen.getByRole('menuitem', { name: 'Переименовать' })).toHaveFocus();
  await user.keyboard('{End}{Enter}');

  expect(remove).toHaveBeenCalledOnce();
  expect(rename).not.toHaveBeenCalled();
  await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
  expect(trigger).toHaveFocus();
});

it('сообщение показывается, действие выполняется один раз и закрывает его', async () => {
  const user = userEvent.setup();
  const undo = vi.fn();
  render(<Toaster />);
  showToast({ text: 'Заметка удалена', action: { label: 'Вернуть', onSelect: undo } });
  expect(await screen.findByText('Заметка удалена')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Вернуть' }));
  expect(undo).toHaveBeenCalledOnce();
  expect(screen.queryByText('Заметка удалена')).not.toBeInTheDocument();
});

it('поле связывает подпись, подсказку и ошибку', () => {
  const { rerender } = render(<Input label="Название" hint="До 80 знаков" />);
  expect(screen.getByLabelText('Название')).toHaveAccessibleDescription('До 80 знаков');
  rerender(<Input label="Название" hint="До 80 знаков" error="Впиши название" />);
  expect(screen.getByLabelText('Название')).toBeInvalid();
  expect(screen.getByLabelText('Название')).toHaveAccessibleDescription('Впиши название');
});

it('переключатели управляются с клавиатуры', async () => {
  const user = userEvent.setup();
  function Example() {
    const [done, setDone] = useState(false);
    const [auto, setAuto] = useState(false);
    const [view, setView] = useState<'day' | 'week'>('day');
    const [color, setColor] = useState<SwatchName | null>(null);
    return (
      <>
        <Checkbox label="Купить цветы" checked={done} onChange={setDone} />
        <Toggle label="Автозапуск" checked={auto} onChange={setAuto} />
        <SegmentedControl
          label="Вид"
          value={view}
          onChange={setView}
          options={[
            { value: 'day', label: 'День' },
            { value: 'week', label: 'Неделя' },
          ]}
        />
        <SwatchPicker label="Цвет" value={color} onChange={setColor} />
      </>
    );
  }
  render(<Example />);
  await user.tab();
  await user.keyboard(' ');
  expect(screen.getByRole('checkbox', { name: 'Купить цветы' })).toBeChecked();
  await user.tab();
  await user.keyboard(' ');
  expect(screen.getByRole('switch', { name: 'Автозапуск' })).toBeChecked();
  await user.click(screen.getByRole('radio', { name: 'Неделя' }));
  expect(screen.getByRole('radio', { name: 'Неделя' })).toBeChecked();
  await user.click(screen.getByRole('radio', { name: 'Синий' }));
  expect(screen.getByRole('radio', { name: 'Синий' })).toBeChecked();
});
